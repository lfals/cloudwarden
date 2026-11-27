// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { pick } from './endpoints'
import { TwoFactorInvalidError, TwoFactorRequiredError } from './errors'
import { CLIENT_NAME, CLIENT_VERSION, DEVICE_TYPE, authEmailHeader, deviceIdentifier } from './endpoints'

const url = (p: string) => generateUrl(`/apps/cofre/proxy/${p}`)
const base = { 'Bitwarden-Client-Version': CLIENT_VERSION, 'Bitwarden-Client-Name': CLIENT_NAME, 'Device-Type': String(DEVICE_TYPE) }

export interface Prelogin { kdf: number; kdfIterations: number; kdfMemory?: number | null; kdfParallelism?: number | null }

export async function prelogin(email: string): Promise<Prelogin> {
	return (await axios.post(url('identity/accounts/prelogin'), { email }, { headers: base })).data
}

export interface TwoFactor { provider: number; token: string }

function twoFactorProviders(data: unknown): number[] | null {
	if (!data || typeof data !== 'object') return null
	const d = data as Record<string, unknown>
	const key = Object.keys(d).find((k) => k.toLowerCase() === 'twofactorproviders')
	if (!key || !Array.isArray(d[key])) return null
	return (d[key] as unknown[]).map(Number)
}

/** O 400 do servidor é a recusa do código (e não, por ex., uma senha trocada entre os passos). */
function isTotpRejection(data: unknown): boolean {
	const d = (data ?? {}) as Record<string, unknown>
	const model = (pick(d, 'errorModel') ?? {}) as Record<string, unknown>
	const msg = String(pick(model, 'message') ?? pick(d, 'message') ?? '')
	// Vaultwarden: "Invalid TOTP code!"; Bitwarden oficial: "Two-step token is invalid".
	return /totp|two.?(factor|step)|verification code/i.test(msg)
}

export async function token(normalizedEmail: string, passwordHash: string, twoFactor?: TwoFactor): Promise<Record<string, unknown>> {
	const form = new URLSearchParams({
		grant_type: 'password', username: normalizedEmail, password: passwordHash,
		scope: 'api offline_access', client_id: CLIENT_NAME,
		deviceType: String(DEVICE_TYPE), deviceIdentifier: deviceIdentifier(), deviceName: 'cofre',
	})
	if (twoFactor) {
		form.set('twoFactorToken', twoFactor.token)
		form.set('twoFactorProvider', String(twoFactor.provider))
		form.set('twoFactorRemember', '0') // lembrar dispositivo fica fora do MVP (D22)
	}
	try {
		return (await axios.post(url('identity/connect/token'), form.toString(), {
			headers: { ...base, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': authEmailHeader(normalizedEmail) },
		})).data
	} catch (e) {
		const res = (e as { response?: { status?: number; data?: unknown } })?.response
		if (res?.status === 400) {
			const providers = twoFactorProviders(res.data)
			// Sem código enviado: o servidor aceitou a senha e pede o segundo fator (lista de provedores).
			if (providers && !twoFactor) throw new TwoFactorRequiredError(providers)
			// Com código enviado, a senha já foi aceita; um 400 aqui é o código recusado
			// ("Invalid TOTP code!", sem lista de provedores). A mensagem crua traz IP/hora do servidor: não repassar.
			if (twoFactor && isTotpRejection(res.data)) throw new TwoFactorInvalidError()
		}
		throw e
	}
}

export async function refresh(refreshToken: string): Promise<Record<string, unknown>> {
	const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: CLIENT_NAME })
	return (await axios.post(url('identity/connect/token'), form.toString(), {
		headers: { ...base, 'Content-Type': 'application/x-www-form-urlencoded' },
	})).data
}

export async function sync(accessToken: string): Promise<Record<string, unknown>> {
	return (await axios.get(url('api/sync') + '?excludeDomains=true', {
		headers: { ...base, 'X-Cofre-Authorization': `Bearer ${accessToken}` },
	})).data
}

export { TwoFactorInvalidError, TwoFactorRequiredError }
