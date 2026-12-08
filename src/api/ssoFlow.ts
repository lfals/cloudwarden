// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

export type AuthenticationMode = 'password' | 'provisioning' | 'sso'

export const SSO_STATE_PREFIX = 'cw1-'
const STORAGE_KEY = 'cloudwarden.sso.pending'
const CALLBACK = '#cloudwarden-sso?'
const TTL = 5 * 60_000
const b64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export interface SsoAttempt {
	state: string
	verifier: string
	/** Nextcloud user who started the transaction: must be the same one on return. */
	email: string
	/** E-mail the authenticated vault account must have. */
	expected: string
	vaultUrl: string
	expires: number
}

export interface SsoCallback {
	code: string
	verifier: string
	expected: string
	expires: number
}

export async function beginSso(vaultUrl: string, email: string, expected = email): Promise<string> {
	const state = SSO_STATE_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)))
	const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)))
	const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
	const attempt: SsoAttempt = { state, verifier, email, expected, vaultUrl, expires: Date.now() + TTL }
	sessionStorage.setItem(STORAGE_KEY, JSON.stringify(attempt))
	const url = new URL(vaultUrl + '/identity/connect/authorize')
	url.search = new URLSearchParams({
		client_id: 'web',
		redirect_uri: vaultUrl + '/sso-connector.html',
		response_type: 'code',
		response_mode: 'query',
		scope: 'api offline_access',
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
	}).toString()
	return url.href
}

/** Consume exactly once, even on mismatch. The bridge delivers the response in a fragment,
 * not a query string: it never reaches the Nextcloud HTTP server or its access log. */
export function consumeSsoCallback(vaultUrl: string, email: string): SsoCallback | null {
	if (!location.hash.startsWith(CALLBACK)) return null
	const hash = location.hash
	history.replaceState(history.state, '', location.pathname + location.search)
	const stored = sessionStorage.getItem(STORAGE_KEY)
	sessionStorage.removeItem(STORAGE_KEY)
	if (!stored) throw new Error('Missing SSO transaction')
	const attempt = JSON.parse(stored) as SsoAttempt
	const params = new URLSearchParams(hash.slice(CALLBACK.length))
	for (const name of ['state', 'code', 'iss', 'scope']) {
		if (params.getAll(name).length !== 1) throw new Error('Invalid SSO response')
	}
	const code = params.get('code')
	if (!attempt || attempt.vaultUrl !== vaultUrl
		|| attempt.email !== email || typeof attempt.expected !== 'string' || !attempt.expected
		|| !Number.isFinite(attempt.expires) || attempt.expires <= Date.now()
		|| !/^cw1-[A-Za-z0-9_-]{43}$/.test(attempt.state)
		|| !/^[A-Za-z0-9_-]{43}$/.test(attempt.verifier)
		|| params.get('state') !== attempt.state
		|| params.get('iss') !== vaultUrl || params.get('scope') !== 'api offline_access'
		|| !code || code.length > 4096 || Array.from(code).some(c => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)) {
		throw new Error('Invalid or expired SSO response')
	}
	return { code, verifier: attempt.verifier, expected: attempt.expected, expires: attempt.expires }
}

/** E-mail typed for the pending transaction of this user and server, to keep it on screen. An expired one only
 * counts on the return from the provider, so that a refused return does not silently swap it. */
export function pendingSsoEmail(vaultUrl: string, email: string): string | null {
	try {
		const attempt = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<SsoAttempt> | null
		if (attempt?.email !== email || attempt.vaultUrl !== vaultUrl) return null
		if (!location.hash.startsWith(CALLBACK) && !((attempt.expires ?? 0) > Date.now())) return null
		return typeof attempt.expected === 'string' && attempt.expected ? attempt.expected : null
	} catch {
		return null
	}
}

export function clearSsoAttempt(): void {
	try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* storage unavailable */ }
	if (location.hash.startsWith(CALLBACK)) history.replaceState(history.state, '', location.pathname + location.search)
}
