// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { t } from '@nextcloud/l10n'
import { masterKey, masterPasswordHash, normalizeEmail, stretchMasterKey, type KdfParams } from '../crypto/kdf'
import { parseEncString } from '../crypto/encString'
import { decrypt, InvalidMacError, symKeyFromBytes, type SymKey } from '../crypto/symmetric'
import { pick } from '../api/endpoints'
import * as api from '../api/proxyTransport'
import { LoginCancelledError, QuickUnlockDisabledError, StaleItemError, TwoFactorRequiredError, VaultLockedError } from '../api/errors'
import { cipherKeyOf, decryptAttachmentFile, MAX_ATTACHMENT_BYTES, prepareAttachment } from '../crypto/attachment'
import { decryptOrganizations, importUserPrivateKey, wipeOrganizations, type OrgContext, type UserRsaKeys } from '../crypto/orgKeys'
import { clearRememberedToken, getRememberedToken, setRememberedToken } from '../api/rememberDevice'
import { decryptCipher, decryptCollection, decryptFolderName, encryptCipherUpdate, encryptNewCipher, encryptText, type CipherDraft, type DecryptedCipher } from '../crypto/cipher'
import { clearClipboardNow } from '../clipboard'
import { open as openSealed, QUICK_UNLOCK_VERSION, randomBytes, seal, wrappingKey, type QuickPayload } from '../crypto/quickUnlock'
import { createPasskey, evaluatePrf, passkeySupported } from '../api/passkey'
import { quickUnlockAllowed } from '../api/quickUnlockPolicy'
import { deleteOwnRecords, deleteRecord, deleteSameRecord, findRecord, putRecord, readRecord, recordIds, replaceRecord, setRecordAuto, type QuickRecord } from '../api/quickUnlockStore'
import { useVault } from './vault'

/** Segundo fator informado pelo usuário: 0 = app autenticador, 1 = e-mail. `remember`: lembrar este dispositivo. */
export interface SecondFactorInput { provider: 0 | 1; code: string; remember?: boolean }

/** `expires_in` válido (número finito > 0) em ms; qualquer outra coisa (string, true, NaN) cai em 1 h. */
const expiresInMs = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 3600) * 1000

/** O servidor recusou o refresh token (expirou, senha mestra trocada ou sessões desautorizadas). */
const isDeadRefreshToken = (e: unknown): boolean => {
	const res = (e as { response?: { status?: number; data?: { error?: unknown } } })?.response
	return (res?.status === 400 || res?.status === 401) && res.data?.error === 'invalid_grant'
}

const userKeyBytes = (key: SymKey): Uint8Array => {
	const out = new Uint8Array(key.enc.length + key.mac.length)
	out.set(key.enc); out.set(key.mac, key.enc.length)
	return out
}

/**
 * Tokens e chaves só em memória. A única exceção é o desbloqueio rápido, opcional e desligado por padrão: ele grava
 * a chave do usuário e o refresh token CIFRADOS com um segredo que só o autenticador reproduz.
 */
export const useSession = defineStore('session', () => {
	const unlocked = ref(false)
	const itemCount = ref(0)
	// O registro do desbloqueio rápido foi apagado por não servir mais: a tela de bloqueio avisa. lock() não o limpa.
	const quickDisabled = ref(false)
	let accessToken = ''
	let userId = ''
	let refreshToken = ''
	let accessExpiresAt = 0
	let generation = 0 // sobe a cada lock(): invalida refreshes em andamento
	let inflight: Promise<string> | null = null
	let loginAbort: AbortController | null = null // lock() o aborta: derivação do Argon2id e etapas seguintes
	let verification: { email: string; pre: KdfParams; wrapped: string } | null = null
	let userKey: ReturnType<typeof symKeyFromBytes> | null = null
	// Itens de organização (somente leitura): chave privada RSA (não exportável) e chaves das organizações, só em memória.
	let rsaKeys: UserRsaKeys | null = null
	let orgs = new Map<string, OrgContext>()
	// Desbloqueio rápido desta sessão: registro e chave de embrulho (não exportável), para regravar o refresh token renovado.
	let quick: { record: QuickRecord; key: CryptoKey } | null = null
	let enrollAbort: AbortController | null = null // lock() fecha o pedido de ativação aberto no autenticador

	/**
	 * Decifra o `/api/sync`: itens (com a chave do usuário ou a da organização), pastas e coleções. A chave privada
	 * RSA só é importada se o usuário tem organizações; uma falha nela deixa os itens de organização indisponíveis,
	 * sem derrubar o login.
	 */
	async function decryptSync(data: Record<string, unknown>, key: SymKey, priv: string | undefined, rsaIn: UserRsaKeys | null) {
		const profile = pick<Record<string, unknown>>(data, 'profile') ?? {}
		const rawOrgs = pick<Record<string, unknown>[]>(profile, 'organizations') ?? []
		let rsa = rsaIn
		if (!rsa && rawOrgs.length) {
			const encPriv = priv || pick<string>(profile, 'privateKey')
			if (typeof encPriv === 'string' && encPriv) {
				try { rsa = await importUserPrivateKey(encPriv, key) } catch { rsa = null }
			}
		}
		const found = rsa && rawOrgs.length ? await decryptOrganizations(rawOrgs, rsa) : new Map<string, OrgContext>()
		const raws = pick<Record<string, unknown>[]>(data, 'ciphers') ?? []
		const items = await Promise.all(raws.map((c) => decryptCipher(c, key, found)))
		const folders = await Promise.all((pick<Record<string, unknown>[]>(data, 'folders') ?? []).map((f) => decryptFolderName(f, key)))
		const collections = (await Promise.all((pick<Record<string, unknown>[]>(data, 'collections') ?? []).map((c) => decryptCollection(c, found))))
			.filter((c): c is NonNullable<typeof c> => c !== null)
		const organizations = [...found.values()].map((o) => ({ id: o.id, name: o.name }))
		return { raws, items, folders, collections, organizations, orgs: found, rsa }
	}

	/** Só publica chave e tokens na store depois que TUDO deu certo (login por senha ou desbloqueio rápido). */
	function publish(s: {
		verification: NonNullable<typeof verification>; userKey: SymKey; userId: string
		accessToken: string; refreshToken: string; expiresIn: unknown; decrypted: Awaited<ReturnType<typeof decryptSync>>
	}): void {
		const { raws, items, folders, collections, organizations } = s.decrypted
		verification = s.verification
		userKey = s.userKey
		rsaKeys = s.decrypted.rsa
		orgs = s.decrypted.orgs
		userId = s.userId
		accessToken = s.accessToken
		refreshToken = s.refreshToken
		accessExpiresAt = Date.now() + expiresInMs(s.expiresIn)
		useVault().load(items, folders, raws, { organizations, collections })
		itemCount.value = items.filter((i) => i.deletedDate === null).length
		unlocked.value = true
		quickDisabled.value = false
	}

	/**
	 * `second`: o segundo fator, quando o servidor já o pediu. Uma string é o código do app autenticador.
	 * Com `{ provider: 1, code: '' }` o servidor é solicitado a enviar (ou reenviar) o código por e-mail.
	 */
	async function login(email: string, password: string, second?: string | SecondFactorInput, ssoResponse?: Record<string, unknown>): Promise<void> {
		const e = normalizeEmail(email)
		const sf: SecondFactorInput | undefined = typeof second === 'string' ? { provider: 0, code: second } : second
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
		let decrypted: Awaited<ReturnType<typeof decryptSync>> | undefined
		try {
			// Dentro do try: se o prelogin falhar DEPOIS de um cancelamento, o erro vira LoginCancelledError.
			const pre: KdfParams = ssoResponse ? {
				kdf: pick<number>(ssoResponse, 'Kdf') ?? -1,
				kdfIterations: pick<number>(ssoResponse, 'KdfIterations') ?? -1,
				kdfMemory: pick<number>(ssoResponse, 'KdfMemory'),
				kdfParallelism: pick<number>(ssoResponse, 'KdfParallelism'),
			} : await api.prelogin(e) // o piso/teto do KDF é validado em masterKey()
			guard()
			mk = await masterKey(password, e, pre, ctrl.signal)
			guard()
			let res: Record<string, unknown>
			if (ssoResponse) {
				// SSO already authenticated the user; the master password is only used locally to decrypt.
				res = ssoResponse
			} else {
				const code = sf?.code.trim() ?? ''
				const tf = code ? { provider: sf!.provider, token: code, remember: sf!.remember } : undefined
				// Sem código na mão, tenta o token de "lembrar este dispositivo" (provedor 5), se houver um.
				const remembered = tf ? null : getRememberedToken(e)
				const authHash = await masterPasswordHash(mk, password)
				guard() // abandono durante o hash: não envia o token (nem o código 2FA) ao servidor
				try {
					res = await api.token(e, authHash, tf ?? (remembered ? { provider: 5, token: remembered } : undefined))
				} catch (err) {
					if (!(err instanceof TwoFactorRequiredError)) throw err
					if (remembered) clearRememberedToken(e) // expirou ou é de outro dispositivo: pede o código normalmente
					const hasAuthenticator = err.providers.includes(0)
					const hasEmail = err.providers.includes(1)
					// Só app autenticador (0) e e-mail (1) são suportados.
					if (!hasAuthenticator && !hasEmail) {
						throw new Error(t('cloudwarden', 'This account requires a second factor that is not supported yet (authenticator app or email).'), { cause: err })
					}
					// O Vaultwarden só envia o e-mail quando o cliente pede. Envia sozinho se o e-mail é o único método;
					// com os dois, só quando o usuário escolheu o e-mail.
					if (hasEmail && (!hasAuthenticator || sf?.provider === 1)) {
						guard()
						await api.sendEmailCode(e, authHash)
						throw new TwoFactorRequiredError(err.providers, err.emailHint, true)
					}
					throw err
				}
			}

			guard()
			// Token de "lembrar este dispositivo": o servidor só o devolve se o usuário pediu.
			const rememberToken = pick<string>(res, 'TwoFactorToken')
			if (sf?.remember && typeof rememberToken === 'string' && rememberToken) setRememberedToken(e, rememberToken)
			const key = pick<string>(res, 'Key')
			const priv = pick<string>(res, 'PrivateKey')
			if (!key) throw new Error(t('cloudwarden', 'Response without a user key'))
			// V2 (tipo 7) recusado já aqui, antes de qualquer decifragem.
			for (const s of [key, priv]) if (typeof s === 'string') parseEncString(s)

			stretched = await stretchMasterKey(mk)
			raw = await decrypt(parseEncString(key), stretched)
			uk = symKeyFromBytes(raw) // rejeita ≠ 64 B
			const key2 = uk
			const token = pick<string>(res, 'access_token')
			if (typeof token !== 'string' || !token) throw new Error(t('cloudwarden', 'Response without a user key'))
			const refresh = String(pick(res, 'refresh_token') ?? '')

			guard()
			const data = await api.sync(token)
			guard()
			const profile = pick<Record<string, unknown>>(data, 'profile') ?? {}
			if (ssoResponse && normalizeEmail(pick<string>(profile, 'email') ?? '') !== e) {
				throw new Error(t('cloudwarden', 'The authenticated account does not match the institutional email.'))
			}
			const profileId = pick<string>(profile, 'id')
			const privEnc = typeof priv === 'string' ? priv : undefined
			decrypted = await decryptSync(data, key2, privEnc, null)

			guard() // cancelado no meio: não publica nada
			published = true // daqui em diante as cópias pertencem à store
			publish({
				verification: { email: e, pre, wrapped: key }, userKey: uk, userId: typeof profileId === 'string' ? profileId : '',
				accessToken: token, refreshToken: refresh, expiresIn: pick(res, 'expires_in'), decrypted,
			})
		} catch (raw_) {
			// Abortar o Argon2id rejeita com outro erro: se foi cancelado, o erro de verdade é o cancelamento.
			const err = ctrl.signal.aborted ? new LoginCancelledError() : raw_
			// Cancelamento: quem cancelou (lock()/login novo) já cuida do estado; não derrubar a sessão mais nova.
			if (!(err instanceof LoginCancelledError) && gen === generation) lock()
			if (!published) { // as cópias locais nunca chegaram à store
				uk?.enc.fill(0); uk?.mac.fill(0)
				if (decrypted) wipeOrganizations(decrypted.orgs)
			}
			throw err
		} finally {
			if (loginAbort === ctrl) loginAbort = null
			mk?.fill(0)
			stretched?.enc.fill(0); stretched?.mac.fill(0)
			raw?.fill(0)
		}
	}

	const unlockSso = (email: string, password: string, response: Record<string, unknown>) => login(email, password, undefined, response)

	// -------------------------------------------------------------------
	// Desbloqueio rápido (passkey com PRF)

	/** Cifra o material atual para o registro, com IV novo. */
	async function sealRecord(record: Omit<QuickRecord, 'iv' | 'data'>, key: CryptoKey, payload: QuickPayload): Promise<QuickRecord> {
		const sealed = await seal(payload, key, record)
		return { ...record, ...sealed }
	}

	/** Guarda o refresh token renovado. Falhar aqui não derruba a sessão: o anterior continua valendo no Vaultwarden. */
	async function storeRefreshToken(target: NonNullable<typeof quick>, payload: QuickPayload): Promise<void> {
		try {
			const next = await sealRecord(target.record, target.key, payload)
			await replaceRecord(next)
			target.record = next // é com esta gravação que uma recusa posterior se compara
		} catch { /* armazenamento indisponível */ } finally {
			payload.userKey.fill(0)
		}
	}

	/**
	 * Passo 1 da ativação: confere a senha mestra. Só com ela certa devolve o passo 2, que cria a passkey (uma vez),
	 * pede o segredo do PRF e grava o registro. O passo 2 pode ser repetido se o pedido for cancelado.
	 */
	async function prepareQuickUnlock(password: string): Promise<(() => Promise<void>) | null> {
		const gen = generation
		if (!(await verifyPassword(password)) || gen !== generation) return null
		let passkey: Awaited<ReturnType<typeof createPasskey>> | undefined
		return async () => {
			ensureSame(gen)
			const account = verification
			const ids = account && await recordIds(account.email)
			if (!quickUnlockAllowed() || !account || !ids || !refreshToken) throw new Error(t('cloudwarden', 'Quick unlock is not available for this session.'))
			ensureSame(gen)
			enrollAbort?.abort()
			const ctrl = new AbortController()
			enrollAbort = ctrl
			let secret: Uint8Array | undefined
			try {
				passkey ??= await createPasskey(account.email, ctrl.signal)
				const { id: credentialId, kind } = passkey
				ensureSame(gen)
				const prfSalt = randomBytes(32)
				const hkdfSalt = randomBytes(32)
				secret = await evaluatePrf(credentialId, prfSalt, ctrl.signal)
				const key = await wrappingKey(secret, hkdfSalt)
				ensureSame(gen)
				const bytes = userKeyBytes(userKey!)
				let record: QuickRecord
				try {
					record = await sealRecord({ version: QUICK_UNLOCK_VERSION, ...ids, credentialId, prfSalt, hkdfSalt, createdAt: new Date().toISOString(), kind },
						key, { userKey: bytes, refreshToken, email: account.email })
				} finally {
					bytes.fill(0)
				}
				ensureSame(gen)
				await putRecord(record)
				if (gen === generation) quick = { record, key }
			} catch (e) {
				throw gen === generation ? e : new VaultLockedError()
			} finally {
				secret?.fill(0)
				if (enrollAbort === ctrl) enrollAbort = null
			}
		}
	}

	// Gravações da preferência em fila, na ordem dos cliques; a fila é da store porque o diálogo pode fechar antes dela.
	let preferenceWrites: Promise<unknown> = Promise.resolve()

	/** Registro deste dispositivo para a conta aberta (data de ativação e preferência), ou null. */
	async function quickUnlockInfo(): Promise<{ createdAt: string; auto: boolean } | null> {
		await preferenceWrites
		const record = verification ? await findRecord(verification.email, true) : null
		return record && { createdAt: record.createdAt, auto: record.auto === true }
	}

	/** false: não há mais registro para guardar a preferência. */
	function setQuickUnlockAuto(auto: boolean): Promise<boolean> {
		const account = verification
		const write = preferenceWrites.then(async () => {
			const ids = account && await recordIds(account.email)
			if (!ids) throw new VaultLockedError()
			return setRecordAuto(ids.owner, ids.account, auto)
		})
		preferenceWrites = write.catch(() => {})
		return write
	}

	/** Apaga um registro que não serve mais e liga o aviso da tela de bloqueio. false: o gravado já é outro. */
	async function dropRecord(record: QuickRecord): Promise<boolean> {
		const dropped = await deleteSameRecord(record)
		if (dropped) quickDisabled.value = true
		return dropped
	}

	/** Apaga o registro local; daí em diante só a senha mestra abre o cofre. */
	async function disableQuickUnlock(): Promise<void> {
		const ids = verification && await recordIds(verification.email)
		if (!ids) throw new VaultLockedError()
		quick = null
		await deleteRecord(ids.owner, ids.account)
	}

	/** Registro a oferecer na tela de desbloqueio, ou null (sem suporte do navegador, nunca oferece). */
	async function quickUnlockFor(email: string, strict = false): Promise<QuickRecord | null> {
		try {
			if (!quickUnlockAllowed()) {
				await deleteOwnRecords()
				return null
			}
			return (await passkeySupported()) ? await findRecord(email, strict) : null
		} catch {
			return null
		}
	}

	/**
	 * Abre o cofre com a passkey: segredo do PRF, decifra chave do usuário e refresh token, renova o access token,
	 * sincroniza e publica. Mesmo padrão de cancelamento e limpeza do login(). O registro é apagado quando o material
	 * não serve mais (refresh token recusado, formato desconhecido ou chave que não confere). Cancelar o pedido no
	 * autenticador, rede e limite de tentativas o mantêm; uma credencial removida é indistinguível de um cancelamento.
	 */
	async function unlockWithPasskey(offered: QuickRecord): Promise<void> {
		const gen = generation
		loginAbort?.abort()
		const ctrl = new AbortController()
		loginAbort = ctrl
		const guard = () => { if (ctrl.signal.aborted || gen !== generation) throw new LoginCancelledError() }

		let secret: Uint8Array | undefined
		let raw: Uint8Array | undefined
		let uk: ReturnType<typeof symKeyFromBytes> | undefined
		let decrypted: Awaited<ReturnType<typeof decryptSync>> | undefined
		let published = false
		let record = offered
		const failed = () => new Error(t('cloudwarden', 'Could not unlock with the passkey.'))
		const invalidate = async (): Promise<never> => {
			throw (await dropRecord(record)) ? new QuickUnlockDisabledError() : failed()
		}
		/** O registro gravado agora; desativado em outra aba, a cópia desta tela não abre mais o cofre. */
		const stored = async (): Promise<QuickRecord> => {
			const current = await readRecord(offered.owner, offered.account)
			if (current) return current
			quickDisabled.value = true
			throw new QuickUnlockDisabledError()
		}
		try {
			record = await stored()
			guard()
			const bytes = [record.credentialId, record.prfSalt, record.hkdfSalt, record.iv, record.data]
			if (record.version !== QUICK_UNLOCK_VERSION || !bytes.every((b) => ArrayBuffer.isView(b) && b.byteLength > 0)) await invalidate()
			secret = await evaluatePrf(record.credentialId, record.prfSalt, ctrl.signal)
			guard()
			const key = await wrappingKey(secret, record.hkdfSalt)
			const payload = await openSealed(record, key, record).catch(invalidate)
			raw = payload.userKey
			const email = payload.email
			// O registro precisa ser deste usuário do Nextcloud e do e-mail que ele cifra.
			const ids = await recordIds(email)
			if (!ids || ids.owner !== record.owner || ids.account !== record.account) throw failed()
			uk = symKeyFromBytes(raw)
			guard()

			let res!: Record<string, unknown>
			try {
				res = await api.refresh(payload.refreshToken)
			} catch (err) {
				if (!isDeadRefreshToken(err)) throw err
				await invalidate()
			}
			const token = pick<string>(res, 'access_token')
			if (typeof token !== 'string' || !token) throw new Error(t('cloudwarden', 'Refresh response without an access token'))
			const next = pick<string>(res, 'refresh_token')
			const refresh_ = typeof next === 'string' && next ? next : payload.refreshToken
			const target = { record, key }
			// Antes do sync: mesmo que ele falhe, o prazo de 30 dias do token novo não se perde.
			await storeRefreshToken(target, { userKey: raw.slice(), refreshToken: refresh_, email })
			record = target.record

			guard()
			// O KDF e a chave embrulhada vêm do servidor, atuais: servem para o "pedir a senha mestra de novo" dos itens.
			const [pre, data] = await Promise.all([api.prelogin(email), api.sync(token)])
			guard()
			const profile = pick<Record<string, unknown>>(data, 'profile') ?? {}
			const wrapped = pick<string>(profile, 'key')
			if (typeof wrapped !== 'string' || !wrapped) throw new Error(t('cloudwarden', 'Response without a user key'))
			// A chave guardada precisa abrir a chave privada da conta: se não abre, a chave do usuário mudou.
			const priv = pick<string>(profile, 'privateKey')
			parseEncString(wrapped)
			// Só um MAC recusado prova isso: uma chave privada ilegível ou de outro formato não apaga o registro.
			let sealedPrivate: ReturnType<typeof parseEncString> | undefined
			try { if (typeof priv === 'string' && priv) sealedPrivate = parseEncString(priv) } catch { /* sem o que conferir */ }
			// IV e MAC truncados também falhariam a verificação com a chave certa.
			if (sealedPrivate?.type === 2 && sealedPrivate.iv.length === 16 && sealedPrivate.mac?.length === 32) {
				try {
					(await decrypt(sealedPrivate, uk)).fill(0)
				} catch (err) {
					if (err instanceof InvalidMacError) await invalidate()
				}
			}
			if (normalizeEmail(pick<string>(profile, 'email') ?? '') !== email) throw failed()
			const profileId = pick<string>(profile, 'id')
			decrypted = await decryptSync(data, uk, undefined, null)
			// Desativado (ou desativado e ativado de novo) enquanto o desbloqueio corria: esta tentativa não vale mais.
			if (String((await stored()).credentialId) !== String(record.credentialId)) throw failed()

			guard()
			published = true
			quick = target
			publish({
				verification: { email, pre, wrapped }, userKey: uk, userId: typeof profileId === 'string' ? profileId : '',
				accessToken: token, refreshToken: refresh_, expiresIn: pick(res, 'expires_in'), decrypted,
			})
		} catch (raw_) {
			const err = ctrl.signal.aborted ? new LoginCancelledError() : raw_
			if (!(err instanceof LoginCancelledError) && gen === generation) lock()
			if (!published) {
				uk?.enc.fill(0); uk?.mac.fill(0)
				if (decrypted) wipeOrganizations(decrypted.orgs)
			}
			throw err
		} finally {
			if (loginAbort === ctrl) loginAbort = null
			secret?.fill(0)
			raw?.fill(0)
		}
	}

	function lock(): void {
		loginAbort?.abort()
		loginAbort = null
		enrollAbort?.abort()
		enrollAbort = null
		quick = null
		verification = null
		generation++
		inflight = null
		accessToken = ''
		userId = ''
		refreshToken = ''
		accessExpiresAt = 0
		userKey?.enc.fill(0)
		userKey?.mac.fill(0)
		userKey = null
		rsaKeys = null
		wipeOrganizations(orgs)
		unlocked.value = false
		itemCount.value = 0
		useVault().clear()
		void clearClipboardNow() // não deixa um segredo copiado na área de transferência depois de bloquear
	}

	async function verifyPassword(password: string): Promise<boolean> {
		const account = verification
		const gen = generation
		if (!account || !userKey) return false
		let mk: Uint8Array | undefined
		let stretched: Awaited<ReturnType<typeof stretchMasterKey>> | undefined
		let raw: Uint8Array | undefined
		try {
			mk = await masterKey(password, account.email, account.pre)
			stretched = await stretchMasterKey(mk)
			raw = await decrypt(parseEncString(account.wrapped), stretched)
			return generation === gen && account === verification && raw.length === 64
				&& raw.every((byte, i) => byte === (i < 32 ? userKey?.enc[i] : userKey?.mac[i - 32]))
		} catch {
			return false
		} finally {
			mk?.fill(0)
			stretched?.enc.fill(0)
			stretched?.mac.fill(0)
			raw?.fill(0)
		}
	}

	/** Access token válido: renova com o refresh token se faltar menos de 1 min para expirar. */
	async function freshAccessToken(): Promise<string> {
		if (!accessToken) throw new VaultLockedError()
		if (!refreshToken || Date.now() <= accessExpiresAt - 60_000) return accessToken
		// Chamadas simultâneas compartilham UMA renovação (o servidor pode rotacionar o refresh token).
		inflight ??= (async () => {
			const gen = generation
			try {
				const r = await api.refresh(refreshToken)
				if (gen !== generation) throw new VaultLockedError() // bloqueou durante a renovação: não ressuscita tokens
				const next = pick<string>(r, 'access_token')
				if (typeof next !== 'string' || !next) throw new Error(t('cloudwarden', 'Refresh response without an access token'))
				const rt = pick<string>(r, 'refresh_token')
				accessToken = next
				refreshToken = typeof rt === 'string' && rt ? rt : refreshToken
				accessExpiresAt = Date.now() + expiresInMs(pick(r, 'expires_in'))
				if (quick && userKey && verification) void storeRefreshToken(quick, { userKey: userKeyBytes(userKey), refreshToken, email: verification.email })
				return accessToken
			} catch (err) {
				// Sessão aberta com a passkey (ou que a ativou) e token recusado: o registro guarda o mesmo token.
				if (gen === generation && quick && isDeadRefreshToken(err)) await dropRecord(quick.record).catch(() => {})
				if (gen === generation) lock() // sem como renovar: bloqueia (só a sessão que iniciou a renovação)
				throw err
			} finally {
				if (gen === generation) inflight = null
			}
		})()
		return inflight
	}

	// -------------------------------------------------------------------
	// Escrita (Fase 2)

	/** Garante cofre desbloqueado e devolve chave, usuário e a geração atual (para detectar bloqueio no meio). */
	function writeContext() {
		if (!userKey || !userId) throw new VaultLockedError()
		return { key: userKey, uid: userId, gen: generation }
	}
	const ensureSame = (gen: number) => { if (gen !== generation) throw new VaultLockedError() }

	/** Ressincroniza o cofre (depois de conflito, lixeira/restauração ou exclusão de pasta). Mantém a seleção. */
	async function refreshVault(): Promise<void> {
		const { key, gen } = writeContext()
		const data = await api.sync(await freshAccessToken())
		ensureSame(gen)
		const { raws, items, folders, collections, organizations, orgs: found, rsa } = await decryptSync(data, key, undefined, rsaKeys)
		if (gen !== generation) { wipeOrganizations(found); throw new VaultLockedError() }
		wipeOrganizations(orgs)
		orgs = found
		rsaKeys = rsa
		const vault = useVault()
		const keep = vault.selectedId
		vault.load(items, folders, raws, { organizations, collections })
		if (keep && items.some((i) => i.id === keep)) vault.selectedId = keep
		itemCount.value = items.filter((i) => i.deletedDate === null).length
	}

	/** Cria (sem `id`) ou edita um item. O servidor devolve o item com a nova revisão. */
	async function saveCipher(draft: CipherDraft, id?: string): Promise<DecryptedCipher> {
		const { key: sessionKey, uid, gen } = writeContext()
		const key = { enc: sessionKey.enc.slice(), mac: sessionKey.mac.slice() }
		try {
			const vault = useVault()
			const token = await freshAccessToken()
			ensureSame(gen)
			let res: Record<string, unknown>
			if (id) {
				const raw = vault.rawOf(id)
				if (!raw) throw new Error(t('cloudwarden', 'Item not found'))
				const current = mutableItem(id)
				if (draft.revisionDate !== undefined && draft.revisionDate !== current.revisionDate) throw new StaleItemError()
				const oldPassword = current.login?.password ?? ''
				const body = await encryptCipherUpdate(draft, raw, key, uid, oldPassword, new Date().toISOString())
				try {
					ensureSame(gen)
					res = await api.updateCipher(token, id, body)
				} catch (e) {
					if (gen === generation && e instanceof StaleItemError) await refreshVault() // outro cliente editou antes: traz a versão atual
					throw e
				}
			} else {
				const body = await encryptNewCipher(draft, key, uid)
				ensureSame(gen)
				res = await api.createCipher(token, body)
			}
			ensureSame(gen)
			const dec = await decryptCipher(res, key)
			ensureSame(gen)
			vault.upsert(dec, res)
			itemCount.value = vault.items.filter((i) => i.deletedDate === null).length
			return dec
		} finally {
			key.enc.fill(0)
			key.mac.fill(0)
		}
	}

	function mutableItem(id: string) {
		const item = useVault().items.find((candidate) => candidate.id === id)
		if (!item || item.unavailable) throw new Error(t('cloudwarden', 'Item unavailable'))
		// Itens de organização foram lidos com a chave da organização: regravá-los com a do usuário os corromperia.
		if (item.readOnly) {
			throw new Error(item.readOnlyReason === 'type'
				? t('cloudwarden', 'SSH keys are read-only in this version')
				: t('cloudwarden', 'Organization items are read-only in this version'))
		}
		return item
	}

	async function setTrashed(id: string, trashed: boolean): Promise<void> {
		const { gen } = writeContext()
		const token = await freshAccessToken()
		ensureSame(gen)
		mutableItem(id)
		await (trashed ? api.trashCipher(token, id) : api.restoreCipher(token, id))
		ensureSame(gen)
		await refreshVault() // o servidor muda a data de revisão: sem isso a próxima edição daria conflito
	}
	// -----------------------------------------------------------------------
	// Anexos

	/** Baixa e decifra um anexo. Funciona também para itens de organização (somente leitura). */
	async function downloadAttachment(cipherId: string, attachmentId: string): Promise<{ name: string; data: Uint8Array }> {
		const { key, gen } = writeContext()
		const vault = useVault()
		const raw = vault.rawOf(cipherId)
		const rawAtt = (pick<Record<string, unknown>[] | null>(raw ?? {}, 'attachments') ?? []).find((a) => String(pick(a, 'id')) === attachmentId)
		const meta = vault.items.find((i) => i.id === cipherId)?.attachments?.find((a) => a.id === attachmentId)
		if (!raw || !rawAtt || !meta) throw new Error(t('cloudwarden', 'Attachment not found'))
		const cipherKey = await cipherKeyOf(raw, key, orgs)
		const token = await freshAccessToken()
		ensureSame(gen)
		const encrypted = await api.downloadAttachment(token, cipherId, attachmentId)
		ensureSame(gen)
		const data = await decryptAttachmentFile(rawAtt, cipherKey, encrypted)
		if (gen !== generation) { data.fill(0); throw new VaultLockedError() }
		return { name: meta.name, data }
	}

	/** Anexa um arquivo a um item pessoal (itens de organização são somente leitura). */
	async function addAttachment(cipherId: string, name: string, plain: Uint8Array): Promise<void> {
		const { key, gen } = writeContext()
		const item = mutableItem(cipherId)
		if (item.deletedDate) throw new Error(t('cloudwarden', 'Restore the item from the trash before attaching files'))
		if (plain.length > MAX_ATTACHMENT_BYTES) throw new Error(t('cloudwarden', 'The file is too large (25 MB maximum)'))
		const raw = useVault().rawOf(cipherId)
		if (!raw) throw new Error(t('cloudwarden', 'Item not found'))
		const cipherKey = await cipherKeyOf(raw, key, orgs)
		const prepared = await prepareAttachment(plain, name, cipherKey)
		const token = await freshAccessToken()
		ensureSame(gen)
		const { attachmentId } = await api.createAttachment(token, cipherId, prepared.meta)
		ensureSame(gen)
		await api.uploadAttachment(token, cipherId, attachmentId, prepared.file)
		ensureSame(gen)
		await refreshVault() // o servidor muda a revisão do item e passa a listar o anexo
	}

	async function removeAttachment(cipherId: string, attachmentId: string): Promise<void> {
		const { gen } = writeContext()
		const item = mutableItem(cipherId)
		if (!item.attachments?.some((a) => a.id === attachmentId)) throw new Error(t('cloudwarden', 'Attachment not found'))
		const token = await freshAccessToken()
		ensureSame(gen)
		await api.deleteAttachment(token, cipherId, attachmentId)
		ensureSame(gen)
		await refreshVault()
	}

	const trashCipher = (id: string) => setTrashed(id, true)
	const restoreCipher = (id: string) => setTrashed(id, false)

	async function deleteCipherForever(id: string): Promise<void> {
		const { gen } = writeContext()
		await refreshVault()
		const token = await freshAccessToken()
		ensureSame(gen)
		if (!mutableItem(id).deletedDate) throw new Error(t('cloudwarden', 'The item must be in the trash'))
		await api.deleteCipher(token, id)
		ensureSame(gen)
		const vault = useVault()
		vault.remove(id)
		itemCount.value = vault.items.filter((i) => i.deletedDate === null).length
	}

	/** Cria (sem `id`) ou renomeia uma pasta. */
	async function saveFolder(name: string, id?: string): Promise<void> {
		const { key, gen } = writeContext()
		const token = await freshAccessToken()
		const body = { name: await encryptText(name.trim(), key) }
		ensureSame(gen)
		if (id) await api.updateFolder(token, id, body)
		else await api.createFolder(token, body)
		ensureSame(gen)
		await refreshVault()
	}

	async function deleteFolder(id: string): Promise<void> {
		const { gen } = writeContext()
		const token = await freshAccessToken()
		ensureSame(gen)
		await api.deleteFolder(token, id)
		ensureSame(gen)
		const vault = useVault()
		if (vault.folderFilter === id) vault.folderFilter = null
		await refreshVault() // os itens da pasta passam a ficar sem pasta no servidor
	}

	return { unlocked, itemCount, quickDisabled, login, unlockSso, unlockWithPasskey, quickUnlockFor, prepareQuickUnlock, quickUnlockInfo, setQuickUnlockAuto, disableQuickUnlock, accountEmail: () => verification?.email ?? '', verifyPassword, lock, freshAccessToken, hasKey: () => userKey !== null, refreshVault, saveCipher, trashCipher, restoreCipher, deleteCipherForever, downloadAttachment, addAttachment, removeAttachment, saveFolder, deleteFolder }
})
