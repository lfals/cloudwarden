// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { pick } from './endpoints'
import { StaleItemError, TwoFactorInvalidError, TwoFactorRequiredError, SsoRequiredError } from './errors'
import { CLIENT_NAME, CLIENT_VERSION, DEVICE_TYPE, authEmailHeader, deviceIdentifier } from './endpoints'

const url = (p: string) => generateUrl(`/apps/cloudwarden/proxy/${p}`)
const base = { 'Bitwarden-Client-Version': CLIENT_VERSION, 'Bitwarden-Client-Name': CLIENT_NAME, 'Device-Type': String(DEVICE_TYPE) }

export interface Prelogin { kdf: number; kdfIterations: number; kdfMemory?: number | null; kdfParallelism?: number | null }

export async function prelogin(email: string): Promise<Prelogin> {
	return (await axios.post(url('identity/accounts/prelogin'), { email }, { headers: base })).data
}

/** `provider`: 0 = app autenticador, 1 = e-mail, 5 = dispositivo lembrado. `remember` pede ao servidor um token de lembrança. */
export interface TwoFactor { provider: number; token: string; remember?: boolean }

/** E-mail mascarado que o servidor mostra para o provedor 1 (ex.: "e2*******@exemplo.com"). */
function emailHint(data: unknown): string {
	if (!data || typeof data !== 'object') return ''
	const d = data as Record<string, unknown>
	const key = Object.keys(d).find((k) => k.toLowerCase() === 'twofactorproviders2')
	const providers2 = key ? d[key] : undefined
	if (!providers2 || typeof providers2 !== 'object') return ''
	const email = (providers2 as Record<string, unknown>)['1']
	const hint = email && typeof email === 'object' ? pick<string>(email as Record<string, unknown>, 'Email') : undefined
	return typeof hint === 'string' ? hint : ''
}

function twoFactorProviders(data: unknown): number[] | null {
	if (!data || typeof data !== 'object') return null
	const d = data as Record<string, unknown>
	const key = Object.keys(d).find((k) => k.toLowerCase() === 'twofactorproviders')
	if (!key || !Array.isArray(d[key])) return null
	return (d[key] as unknown[]).map(Number)
}

function errorMessage(data: unknown): string {
	const d = (data ?? {}) as Record<string, unknown>
	const model = (pick(d, 'errorModel') ?? {}) as Record<string, unknown>
	return String(pick(model, 'message') ?? pick(d, 'message') ?? '')
}

/** O 400 do servidor é a recusa do código (e não, por ex., uma senha trocada entre os passos). */
function isTotpRejection(data: unknown): boolean {
	const msg = errorMessage(data)
	// Vaultwarden: "Invalid TOTP code!" (app) e "Token is invalid!" / "No token available!" (e-mail);
	// Bitwarden oficial: "Two-step token is invalid".
	return /totp|two.?(factor|step)|verification code|token is invalid|no token available/i.test(msg)
}

export async function token(normalizedEmail: string, passwordHash: string, twoFactor?: TwoFactor): Promise<Record<string, unknown>> {
	const form = new URLSearchParams({
		grant_type: 'password', username: normalizedEmail, password: passwordHash,
		scope: 'api offline_access', client_id: CLIENT_NAME,
		deviceType: String(DEVICE_TYPE), deviceIdentifier: deviceIdentifier(), deviceName: 'cloudwarden',
	})
	if (twoFactor) {
		form.set('twoFactorToken', twoFactor.token)
		form.set('twoFactorProvider', String(twoFactor.provider))
		// Só pede o token de lembrança quando o usuário marcou a opção; o provedor 5 nunca pede outro.
		form.set('twoFactorRemember', twoFactor.remember && twoFactor.provider !== 5 ? '1' : '0')
	}
	try {
		return (await axios.post(url('identity/connect/token'), form.toString(), {
			headers: { ...base, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': authEmailHeader(normalizedEmail) },
		})).data
	} catch (e) {
		const res = (e as { response?: { status?: number; data?: unknown } })?.response
		if (res?.status === 400) {
			if (errorMessage(res.data) === 'SSO sign-in is required') throw new SsoRequiredError()
			const providers = twoFactorProviders(res.data)
			// Sem código enviado: o servidor aceitou a senha e pede o segundo fator (lista de provedores).
			// Um token de dispositivo lembrado recusado (expirou, ou é de outro dispositivo) também volta com a lista.
			if (providers && (!twoFactor || twoFactor.provider === 5)) throw new TwoFactorRequiredError(providers, emailHint(res.data))
			// Com código enviado, a senha já foi aceita; um 400 aqui é o código recusado
			// ("Invalid TOTP code!", sem lista de provedores). A mensagem crua traz IP/hora do servidor: não repassar.
			if (twoFactor && isTotpRejection(res.data)) throw new TwoFactorInvalidError()
		}
		throw e
	}
}

/** Native Vaultwarden OIDC code exchange. The issuer verifies PKCE and the IdP session. */
export async function ssoToken(code: string, verifier: string, totp?: string): Promise<Record<string, unknown>> {
	const form = new URLSearchParams({
		grant_type: 'authorization_code', code, code_verifier: verifier,
		scope: 'api offline_access', client_id: CLIENT_NAME,
		deviceType: String(DEVICE_TYPE), deviceIdentifier: deviceIdentifier(), deviceName: 'cloudwarden',
	})
	if (totp) {
		form.set('twoFactorProvider', '0')
		form.set('twoFactorToken', totp)
		form.set('twoFactorRemember', '0')
	}
	try {
		return (await axios.post(url('identity/connect/token'), form.toString(), {
			headers: { ...base, 'Content-Type': 'application/x-www-form-urlencoded' },
		})).data
	} catch (e) {
		const res = (e as { response?: { status?: number; data?: unknown } })?.response
		if (res?.status === 400) {
			const providers = twoFactorProviders(res.data)
			if (providers) throw new TwoFactorRequiredError(providers, emailHint(res.data))
			if (totp && isTotpRejection(res.data)) throw new TwoFactorInvalidError()
		}
		throw e
	}
}

export async function ssoProfile(token: string): Promise<Record<string, unknown>> {
	return (await axios.get(url('api/accounts/profile'), {
		headers: { ...base, 'X-Cloudwarden-Authorization': `Bearer ${token}` },
	})).data
}

export async function initializeSso(token: string, keys: { hash: string; key: string; publicKey: string; privateKey: string }, signal?: AbortSignal): Promise<void> {
	await axios.post(generateUrl('/apps/cloudwarden/sso/initialize'), keys, {
		headers: { 'X-Cloudwarden-Authorization': `Bearer ${token}` },
		signal,
	})
}

/** Pede ao Vaultwarden que envie o código do 2FA por e-mail (rota pública; ele só envia quando o cliente pede). */
export async function sendEmailCode(normalizedEmail: string, passwordHash: string): Promise<void> {
	await axios.post(url('api/two-factor/send-email-login'), { email: normalizedEmail, masterPasswordHash: passwordHash }, { headers: base })
}

export async function refresh(refreshToken: string): Promise<Record<string, unknown>> {
	const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: CLIENT_NAME })
	return (await axios.post(url('identity/connect/token'), form.toString(), {
		headers: { ...base, 'Content-Type': 'application/x-www-form-urlencoded' },
	})).data
}

export async function sync(accessToken: string): Promise<Record<string, unknown>> {
	return (await axios.get(url('api/sync') + '?excludeDomains=true', {
		headers: { ...base, 'X-Cloudwarden-Authorization': `Bearer ${accessToken}` },
	})).data
}

export { TwoFactorInvalidError, TwoFactorRequiredError }

// ---------------------------------------------------------------------------
// Escrita (Fase 2). Cada chamada passa pela allowlist do proxy (método + UUID estritos).

type Json = Record<string, unknown>

async function write(method: 'POST' | 'PUT' | 'DELETE', path: string, accessToken: string, body?: Json): Promise<Json> {
	try {
		const res = await axios.request({
			method, url: url(path), data: body,
			headers: { ...base, 'X-Cloudwarden-Authorization': `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
		})
		return (res.data && typeof res.data === 'object' ? res.data : {}) as Json
	} catch (e) {
		const res = (e as { response?: { status?: number; data?: unknown } })?.response
		// O Vaultwarden recusa a edição quando lastKnownRevisionDate não bate: "The client copy of this cipher is out of date".
		const d = (res?.data ?? {}) as Record<string, unknown>
		const model = (pick(d, 'errorModel') ?? {}) as Record<string, unknown>
		const msg = String(pick(model, 'message') ?? pick(d, 'message') ?? '')
		if (res?.status === 400 && /out of date|resync/i.test(msg)) throw new StaleItemError()
		throw e
	}
}

export const createCipher = (t: string, body: Json) => write('POST', 'api/ciphers', t, body)
export const updateCipher = (t: string, id: string, body: Json) => write('PUT', `api/ciphers/${id}`, t, body)
export const trashCipher = (t: string, id: string) => write('PUT', `api/ciphers/${id}/delete`, t)
export const restoreCipher = (t: string, id: string) => write('PUT', `api/ciphers/${id}/restore`, t)
export const deleteCipher = (t: string, id: string) => write('DELETE', `api/ciphers/${id}`, t)
export const createFolder = (t: string, body: Json) => write('POST', 'api/folders', t, body)
export const updateFolder = (t: string, id: string, body: Json) => write('PUT', `api/folders/${id}`, t, body)
export const deleteFolder = (t: string, id: string) => write('DELETE', `api/folders/${id}`, t)

// ---------------------------------------------------------------------------
// Anexos. O arquivo viaja CIFRADO; o proxy converte o upload (corpo bruto) no multipart que o Vaultwarden espera.

const authHeader = (accessToken: string) => ({ 'X-Cloudwarden-Authorization': `Bearer ${accessToken}` })

/** Passo 1 do upload: registra o anexo (chave e nome cifrados, tamanho) e recebe o id. */
export async function createAttachment(accessToken: string, cipherId: string, meta: Json): Promise<{ attachmentId: string }> {
	const res = await write('POST', `api/ciphers/${cipherId}/attachment/v2`, accessToken, meta)
	const attachmentId = pick<string>(res, 'attachmentId')
	if (typeof attachmentId !== 'string' || !attachmentId) throw new Error('Resposta sem id de anexo')
	return { attachmentId }
}

/** Passo 2 do upload: o arquivo cifrado como corpo bruto. */
export async function uploadAttachment(accessToken: string, cipherId: string, attachmentId: string, encrypted: Uint8Array): Promise<void> {
	await axios.post(url(`api/ciphers/${cipherId}/attachment/${attachmentId}`), encrypted, {
		headers: { ...base, ...authHeader(accessToken), 'Content-Type': 'application/octet-stream' },
		maxBodyLength: Infinity,
		transformRequest: [(d: unknown) => d],
	})
}

/** Baixa o arquivo cifrado: pede a URL (com um token curto) e busca o conteúdo pelo proxy. */
export async function downloadAttachment(accessToken: string, cipherId: string, attachmentId: string): Promise<Uint8Array> {
	const meta = (await axios.get(url(`api/ciphers/${cipherId}/attachment/${attachmentId}`), { headers: { ...base, ...authHeader(accessToken) } })).data as Record<string, unknown>
	const link = pick<string>(meta, 'url')
	// Só o token interessa: o endereço absoluto é o do Vaultwarden e o navegador nunca fala com ele.
	const token = typeof link === 'string' ? new URL(link, 'http://localhost').searchParams.get('token') : null
	if (!token) throw new Error('Resposta sem token de download')
	const res = await axios.get(url(`attachments/${cipherId}/${attachmentId}`), {
		params: { token }, headers: { ...base, ...authHeader(accessToken) }, responseType: 'arraybuffer',
	})
	return new Uint8Array(res.data as ArrayBuffer)
}

export const deleteAttachment = (accessToken: string, cipherId: string, attachmentId: string) => write('DELETE', `api/ciphers/${cipherId}/attachment/${attachmentId}`, accessToken)

