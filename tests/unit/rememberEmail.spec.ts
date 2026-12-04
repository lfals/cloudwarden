// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ getCurrentUser: vi.fn() }))
vi.mock('@nextcloud/auth', () => auth)
import { clearRememberedEmail, getRememberedEmail, pickInitialEmail, setRememberedEmail } from '../../src/api/rememberEmail'

function fakeStorage() {
	const m = new Map<string, string>()
	return {
		m,
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => { m.set(k, v) },
		removeItem: (k: string) => { m.delete(k) },
	}
}

describe('rememberEmail', () => {
	let store: ReturnType<typeof fakeStorage>
	beforeEach(() => {
		store = fakeStorage()
		vi.stubGlobal('localStorage', store)
		auth.getCurrentUser.mockReturnValue({ uid: 'alice' })
	})
	afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

	it('grava só o e-mail, na chave do UID', () => {
		setRememberedEmail('a@b.c')
		expect([...store.m.entries()]).toEqual([['cloudwarden.lastEmail.alice', 'a@b.c']])
		expect(getRememberedEmail()).toBe('a@b.c')
	})
	it('remove o valor guardado', () => {
		setRememberedEmail('a@b.c')
		clearRememberedEmail()
		expect(store.m.size).toBe(0)
		expect(getRememberedEmail()).toBeNull()
	})
	it('isola por UID: um usuário não vê o e-mail do outro', () => {
		setRememberedEmail('alice@x.y')
		auth.getCurrentUser.mockReturnValue({ uid: 'bob' })
		expect(getRememberedEmail()).toBeNull()
		setRememberedEmail('bob@x.y')
		clearRememberedEmail() // apaga só o do bob
		auth.getCurrentUser.mockReturnValue({ uid: 'alice' })
		expect(getRememberedEmail()).toBe('alice@x.y')
	})
	it('sem usuário/UID não grava nem lê nada', () => {
		auth.getCurrentUser.mockReturnValue(null)
		setRememberedEmail('a@b.c')
		expect(store.m.size).toBe(0)
		expect(getRememberedEmail()).toBeNull()
		auth.getCurrentUser.mockImplementation(() => { throw new Error('sem sessão') })
		expect(() => { setRememberedEmail('a@b.c'); clearRememberedEmail() }).not.toThrow()
		expect(getRememberedEmail()).toBeNull()
	})
	it('e-mail vazio ou só com espaços não grava nem é lido', () => {
		setRememberedEmail('')
		setRememberedEmail('   ')
		expect(store.m.size).toBe(0)
		store.m.set('cloudwarden.lastEmail.alice', '  ')
		expect(getRememberedEmail()).toBeNull()
	})
	it('localStorage bloqueado ou ausente: nada lança, e lê como "sem e-mail"', () => {
		const boom = () => { throw new DOMException('bloqueado', 'SecurityError') }
		vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom })
		expect(() => { setRememberedEmail('a@b.c'); clearRememberedEmail() }).not.toThrow()
		expect(getRememberedEmail()).toBeNull()
		vi.unstubAllGlobals() // localStorage indefinido (node)
		expect(() => { setRememberedEmail('a@b.c'); clearRememberedEmail() }).not.toThrow()
		expect(getRememberedEmail()).toBeNull()
	})
})

describe('pickInitialEmail (prioridade)', () => {
	it('lembrado > e-mail do Nextcloud > vazio', () => {
		expect(pickInitialEmail('lembrado@x.y', 'nc@x.y')).toBe('lembrado@x.y')
		expect(pickInitialEmail(null, 'nc@x.y')).toBe('nc@x.y')
		expect(pickInitialEmail('', 'nc@x.y')).toBe('nc@x.y')
		expect(pickInitialEmail(null, '')).toBe('')
		expect(pickInitialEmail(null, undefined)).toBe('')
		expect(pickInitialEmail('  ', 'nc@x.y')).toBe('nc@x.y')
	})
})
