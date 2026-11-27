// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { pbkdf2Sync, randomBytes, createCipheriv, createHmac } from 'node:crypto'

const EMAIL = 'a@b.c'; const PW = 'senha-teste-123'
const mk = pbkdf2Sync(PW, EMAIL, 100_000, 32, 'sha256')
const expand = (i: string) => createHmac('sha256', mk).update(Buffer.concat([Buffer.from(i), Buffer.from([1])])).digest()
const userKey = randomBytes(64)
function encType2(buf: Buffer, key: Buffer) {
	const iv = randomBytes(16); const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(buf), c.final()])
	const mac = createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest()
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${mac.toString('base64')}`
}
const stretched = Buffer.concat([expand('enc'), expand('mac')])

const api = vi.hoisted(() => ({ prelogin: vi.fn(), token: vi.fn(), sync: vi.fn() }))
vi.mock('../../src/api/proxyTransport', () => api)
import { useSession } from '../../src/stores/session'
import { useVault } from '../../src/stores/vault'

describe('session.login', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
		api.token.mockResolvedValue({ Key: encType2(userKey, stretched), PrivateKey: null, access_token: 'tok' })
	})

	it('sucesso: publica chave, itens e libera', async () => {
		api.sync.mockResolvedValue({ ciphers: [], folders: [] })
		const s = useSession(); await s.login(EMAIL, PW)
		expect(s.unlocked).toBe(true); expect(s.hasKey()).toBe(true)
	})
	it('falha no sync: nada de chave nem token retidos, cofre continua bloqueado', async () => {
		api.sync.mockRejectedValue(new Error('rede'))
		const s = useSession()
		await expect(s.login(EMAIL, PW)).rejects.toThrow('rede')
		expect(s.unlocked).toBe(false); expect(s.hasKey()).toBe(false); expect(useVault().items).toHaveLength(0)
	})
	it('falha antes da chave (token 400): também limpo', async () => {
		api.token.mockRejectedValue(new Error('400'))
		const s = useSession()
		await expect(s.login(EMAIL, PW)).rejects.toThrow('400')
		expect(s.hasKey()).toBe(false)
	})
	it('tipo 7 (V2) é recusado sem reter nada', async () => {
		api.token.mockResolvedValue({ Key: '7.abc', access_token: 'tok' })
		const s = useSession()
		await expect(s.login(EMAIL, PW)).rejects.toThrow(/V2|tipo 7/)
		expect(s.hasKey()).toBe(false)
	})
	it('lock() depois de logar descarta tudo', async () => {
		api.sync.mockResolvedValue({ ciphers: [], folders: [] })
		const s = useSession(); await s.login(EMAIL, PW); s.lock()
		expect(s.unlocked).toBe(false); expect(s.hasKey()).toBe(false)
	})
})
