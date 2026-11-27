// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { masterKey, masterPasswordHash, normalizeEmail, stretchMasterKey } from '../crypto/kdf'
import { parseEncString } from '../crypto/encString'
import { decrypt, symKeyFromBytes } from '../crypto/symmetric'
import { pick } from '../api/endpoints'
import * as api from '../api/proxyTransport'
import { LoginCancelledError, TwoFactorRequiredError } from '../api/errors'
import { decryptCipher, decryptFolderName } from '../crypto/cipher'
import { useVault } from './vault'

/** `expires_in` válido (número finito > 0) em ms; qualquer outra coisa (string, true, NaN) cai em 1 h. */
const expiresInMs = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 3600) * 1000

/** Tokens e chaves só em memória (D11). */
export const useSession = defineStore('session', () => {
	const unlocked = ref(false)
	const itemCount = ref(0)
	let accessToken = ''
	let refreshToken = ''
	let accessExpiresAt = 0
	let generation = 0 // sobe a cada lock(): invalida refreshes em andamento
	let inflight: Promise<string> | null = null
	let loginAbort: AbortController | null = null // lock() o aborta: derivação do Argon2id e etapas seguintes
	let userKey: ReturnType<typeof symKeyFromBytes> | null = null

	/** `twoFactorCode`: código do app autenticador, quando o servidor já pediu o segundo fator. */
	async function login(email: string, password: string, twoFactorCode?: string): Promise<void> {
		const e = normalizeEmail(email)
		const gen = generation // lock() durante o login (bloqueio/abandono) o cancela
		loginAbort?.abort() // um login novo substitui o anterior
		const ctrl = new AbortController()
		loginAbort = ctrl
		const guard = () => { if (ctrl.signal.aborted || gen !== generation) throw new LoginCancelledError() }

		// Material de chave temporário: zerado SEMPRE (sucesso ou falha) no finally.
		let mk: Uint8Array | undefined
		let stretched: { enc: Uint8Array; mac: Uint8Array } | undefined
		let raw: Uint8Array | undefined
		let uk: ReturnType<typeof symKeyFromBytes> | undefined
		let published = false
		try {
			// Dentro do try: se o prelogin falhar DEPOIS de um cancelamento, o erro vira LoginCancelledError.
			const pre = await api.prelogin(e) // o piso/teto do KDF é validado em masterKey()
			guard()
			mk = await masterKey(password, e, pre, ctrl.signal)
			guard()
			const tf = twoFactorCode?.trim() ? { provider: 0, token: twoFactorCode.trim() } : undefined
			let res: Record<string, unknown>
			try {
				const authHash = await masterPasswordHash(mk, password)
				guard() // abandono durante o hash: não envia o token (nem o código 2FA) ao servidor
				res = await api.token(e, authHash, tf)
			} catch (err) {
				// Só o app autenticador (provedor 0) é suportado nesta fase.
				if (err instanceof TwoFactorRequiredError && !err.providers.includes(0)) {
					throw new Error('Esta conta exige um segundo fator que ainda não é suportado (apenas app autenticador).')
				}
				throw err
			}

			guard()
			const key = pick<string>(res, 'Key')
			const priv = pick<string>(res, 'PrivateKey')
			if (!key) throw new Error('Resposta sem chave de usuário')
			// V2 (tipo 7) recusado já aqui, antes de qualquer decifragem (D5).
			for (const s of [key, priv]) if (typeof s === 'string') parseEncString(s)

			stretched = await stretchMasterKey(mk)
			raw = await decrypt(parseEncString(key), stretched)
			uk = symKeyFromBytes(raw) // rejeita ≠ 64 B (D26)
			const key2 = uk
			const token = String(pick(res, 'access_token'))
			const refresh = String(pick(res, 'refresh_token') ?? '')

			guard()
			const data = await api.sync(token)
			guard()
			const raws = (pick<Record<string, unknown>[]>(data, 'ciphers') ?? []).filter((c) => !pick(c, 'deletedDate'))
			const items = await Promise.all(raws.map((c) => decryptCipher(c, key2)))
			const folders = await Promise.all((pick<Record<string, unknown>[]>(data, 'folders') ?? []).map((f) => decryptFolderName(f, key2)))

			guard() // cancelado no meio: não publica nada
			// Só publica chave/token na store depois que TUDO deu certo.
			userKey = uk
			published = true
			accessToken = token
			refreshToken = refresh
			accessExpiresAt = Date.now() + expiresInMs(pick(res, 'expires_in'))
			useVault().load(items, folders)
			itemCount.value = items.length
			unlocked.value = true
		} catch (raw_) {
			// Abortar o Argon2id rejeita com outro erro: se foi cancelado, o erro de verdade é o cancelamento.
			const err = ctrl.signal.aborted ? new LoginCancelledError() : raw_
			// Cancelamento: quem cancelou (lock()/login novo) já cuida do estado; não derrubar a sessão mais nova.
			if (!(err instanceof LoginCancelledError) && gen === generation) lock()
			if (!published) { uk?.enc.fill(0); uk?.mac.fill(0) } // a cópia local nunca chegou à store
			throw err
		} finally {
			if (loginAbort === ctrl) loginAbort = null
			mk?.fill(0)
			stretched?.enc.fill(0); stretched?.mac.fill(0)
			raw?.fill(0)
		}
	}

	function lock(): void {
		loginAbort?.abort()
		loginAbort = null
		generation++
		inflight = null
		accessToken = ''
		refreshToken = ''
		accessExpiresAt = 0
		userKey?.enc.fill(0)
		userKey?.mac.fill(0)
		userKey = null
		unlocked.value = false
		itemCount.value = 0
		useVault().clear()
	}

	/** Access token válido: renova com o refresh token se faltar menos de 1 min para expirar. */
	async function freshAccessToken(): Promise<string> {
		if (!accessToken) throw new Error('Cofre bloqueado')
		if (!refreshToken || Date.now() <= accessExpiresAt - 60_000) return accessToken
		// Chamadas simultâneas compartilham UMA renovação (o servidor pode rotacionar o refresh token).
		inflight ??= (async () => {
			const gen = generation
			try {
				const r = await api.refresh(refreshToken)
				if (gen !== generation) throw new Error('Cofre bloqueado') // bloqueou durante a renovação: não ressuscita tokens
				const next = pick<string>(r, 'access_token')
				if (typeof next !== 'string' || !next) throw new Error('Resposta de renovação sem access token')
				const rt = pick<string>(r, 'refresh_token')
				accessToken = next
				refreshToken = typeof rt === 'string' && rt ? rt : refreshToken
				accessExpiresAt = Date.now() + expiresInMs(pick(r, 'expires_in'))
				return accessToken
			} catch (err) {
				if (gen === generation) lock() // sem como renovar: bloqueia (só a sessão que iniciou a renovação)
				throw err
			} finally {
				if (gen === generation) inflight = null
			}
		})()
		return inflight
	}

	return { unlocked, itemCount, login, lock, freshAccessToken, hasKey: () => userKey !== null }
})
