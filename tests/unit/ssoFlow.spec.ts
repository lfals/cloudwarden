// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginSso, consumeSsoCallback, clearSsoAttempt, pendingSsoEmail } from '../../src/api/ssoFlow'

const base = 'https://vault.example.test'
const email = 'managed@example.test'
let current: { hash: string; pathname: string; search: string }
let values: Map<string, string>

beforeEach(() => {
	current = { hash: '', pathname: '/index.php/apps/cloudwarden/', search: '' }
	values = new Map()
	vi.stubGlobal('location', current)
	vi.stubGlobal('sessionStorage', {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => { values.set(key, value) },
		removeItem: (key: string) => { values.delete(key) },
	})
	vi.stubGlobal('history', { state: null, replaceState: vi.fn(() => { current.hash = '' }) })
})
afterEach(() => vi.unstubAllGlobals())

async function callback() {
	const url = new URL(await beginSso(base, email))
	const state = url.searchParams.get('state')!
	const attempt = JSON.parse(values.get('cloudwarden.sso.pending')!) as { verifier: string; expires: number }
	current.hash = '#cloudwarden-sso?' + new URLSearchParams({ state, code: 'test-code', scope: 'api offline_access', iss: base })
	return { url, attempt }
}

describe('native SSO redirect transaction', () => {
	it('uses a random state and S256 PKCE without sending the verifier in the URL', async () => {
		const { url, attempt } = await callback()
		expect(url.origin).toBe(base)
		expect(url.pathname).toBe('/identity/connect/authorize')
		expect(url.searchParams.get('client_id')).toBe('web')
		expect(url.searchParams.get('redirect_uri')).toBe(base + '/sso-connector.html')
		expect(url.searchParams.get('code_challenge_method')).toBe('S256')
		expect(url.searchParams.get('state')).toMatch(/^cw1-[A-Za-z0-9_-]{43}$/)
		const expected = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(attempt.verifier))).toString('base64url')
		expect(url.searchParams.get('code_challenge')).toBe(expected)
		expect(url.href).not.toContain(attempt.verifier)
		expect(new URL(await beginSso(base, email)).searchParams.get('state')).not.toBe(url.searchParams.get('state'))
	})

	it('consumes only once and clears the browser fragment', async () => {
		const { attempt } = await callback()
		const fragment = current.hash
		expect(consumeSsoCallback(base, email)).toEqual({ code: 'test-code', verifier: attempt.verifier, expected: email, expires: attempt.expires })
		expect(values.size).toBe(0)
		expect(current.hash).toBe('')
		current.hash = fragment
		expect(() => consumeSsoCallback(base, email)).toThrow()
	})

	it.each([
		['state', 'cw1-' + 'a'.repeat(43)],
		['iss', 'https://wrong.example.test'],
		['scope', 'other'],
		['code', 'test code'],
	])('rejects a modified %s', async (name, value) => {
		await callback()
		const params = new URLSearchParams(current.hash.split('?')[1])
		params.set(name, value)
		current.hash = '#cloudwarden-sso?' + params
		expect(() => consumeSsoCallback(base, email)).toThrow()
		expect(values.size).toBe(0)
		expect(current.hash).toBe('')
	})

	it('rejects changed Nextcloud identity, changed server, expired and ambiguous responses', async () => {
		await callback()
		expect(() => consumeSsoCallback(base, 'other@example.test')).toThrow()
		await callback()
		expect(() => consumeSsoCallback('https://other.example.test', email)).toThrow()
		await callback()
		const attempt = JSON.parse(values.get('cloudwarden.sso.pending')!)
		attempt.expires = Date.now() - 1
		values.set('cloudwarden.sso.pending', JSON.stringify(attempt))
		expect(() => consumeSsoCallback(base, email)).toThrow()
		await callback()
		current.hash += '&code=duplicate'
		expect(() => consumeSsoCallback(base, email)).toThrow()
	})

	it('keeps the typed email apart from the Nextcloud user, who must be the same on return', async () => {
		const start = async () => {
			const url = new URL(await beginSso(base, email, 'typed@example.test'))
			current.hash = '#cloudwarden-sso?' + new URLSearchParams({ state: url.searchParams.get('state')!, code: 'test-code', scope: 'api offline_access', iss: base })
		}
		await start()
		expect(pendingSsoEmail(base, email)).toBe('typed@example.test')
		expect(pendingSsoEmail(base, 'other@example.test')).toBeNull()
		expect(pendingSsoEmail('https://other.example.test', email)).toBeNull()
		expect(consumeSsoCallback(base, email)?.expected).toBe('typed@example.test')
		await start()
		expect(() => consumeSsoCallback(base, 'other@example.test')).toThrow()
	})

	it('restores the typed email of an expired attempt only on the return from the provider', async () => {
		await beginSso(base, email, 'typed@example.test')
		const attempt = JSON.parse(values.get('cloudwarden.sso.pending')!)
		attempt.expires = Date.now() - 1
		values.set('cloudwarden.sso.pending', JSON.stringify(attempt))
		current.hash = ''
		expect(pendingSsoEmail(base, email)).toBeNull()
		current.hash = '#cloudwarden-sso?code=x'
		expect(pendingSsoEmail(base, email)).toBe('typed@example.test')
	})

	it('clears abandoned flows', async () => {
		await callback()
		clearSsoAttempt()
		expect(values.size).toBe(0)
		expect(current.hash).toBe('')
	})
})
