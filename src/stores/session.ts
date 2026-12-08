// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { t } from '@nextcloud/l10n'
import { masterKey, masterPasswordHash, normalizeEmail, stretchMasterKey, type KdfParams } from '../crypto/kdf'
import { parseEncString } from '../crypto/encString'
import { decrypt, symKeyFromBytes, type SymKey } from '../crypto/symmetric'
import { pick } from '../api/endpoints'
import * as api from '../api/proxyTransport'
import { LoginCancelledError, StaleItemError, TwoFactorRequiredError, VaultLockedError } from '../api/errors'
import { cipherKeyOf, decryptAttachmentFile, MAX_ATTACHMENT_BYTES, prepareAttachment } from '../crypto/attachment'
import { decryptOrganizations, importUserPrivateKey, wipeOrganizations, type OrgContext, type UserRsaKeys } from '../crypto/orgKeys'
import { clearRememberedToken, getRememberedToken, setRememberedToken } from '../api/rememberDevice'
import { decryptCipher, decryptCollection, decryptFolderName, encryptCipherUpdate, encryptNewCipher, encryptText, type CipherDraft, type DecryptedCipher } from '../crypto/cipher'
import { clearClipboardNow } from '../clipboard'
import { useVault } from './vault'

/** Segundo fator informado pelo usuário: 0 = app autenticador, 1 = e-mail. `remember`: lembrar este dispositivo. */
export interface SecondFactorInput { provider: 0 | 1; code: string; remember?: boolean }

/** `expires_in` válido (número finito > 0) em ms; qualquer outra coisa (string, true, NaN) cai em 1 h. */
const expiresInMs = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 3600) * 1000

/** Tokens e chaves só em memória. */
export const useSession = defineStore('session', () => {
	const unlocked = ref(false)
	const itemCount = ref(0)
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
			const { raws, items, folders } = decrypted

			guard() // cancelado no meio: não publica nada
			// Só publica chave/token na store depois que TUDO deu certo.
			verification = { email: e, pre, wrapped: key }
			userKey = uk
			rsaKeys = decrypted.rsa
			orgs = decrypted.orgs
			userId = typeof profileId === 'string' ? profileId : ''
			published = true
			accessToken = token
			refreshToken = refresh
			accessExpiresAt = Date.now() + expiresInMs(pick(res, 'expires_in'))
			useVault().load(items, folders, raws, { organizations: decrypted.organizations, collections: decrypted.collections })
			itemCount.value = items.filter((i) => i.deletedDate === null).length
			unlocked.value = true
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

	function lock(): void {
		loginAbort?.abort()
		loginAbort = null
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

	return { unlocked, itemCount, login, unlockSso, accountEmail: () => verification?.email ?? '', verifyPassword, lock, freshAccessToken, hasKey: () => userKey !== null, refreshVault, saveCipher, trashCipher, restoreCipher, deleteCipherForever, downloadAttachment, addAttachment, removeAttachment, saveFolder, deleteFolder }
})
