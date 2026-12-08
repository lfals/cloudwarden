// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const EMAIL = 'a@b.c'; const PW = 'senha-teste-123'; const UID = '5bb6c81e-e311-4e14-b508-d81f3f9701b7'
const mk = pbkdf2Sync(PW, EMAIL, 100_000, 32, 'sha256')
const expand = (i: string) => createHmac('sha256', mk).update(Buffer.concat([Buffer.from(i), Buffer.from([1])])).digest()
const stretched = Buffer.concat([expand('enc'), expand('mac')])
const userKey = randomBytes(64)
const encWith = (v: string | Buffer, key: Buffer) => {
	const iv = randomBytes(16); const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(typeof v === 'string' ? Buffer.from(v) : v), c.final()])
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest('base64')}`
}
const E = (v: string) => encWith(v, userKey)

vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null })) // a session.ts o usa no desbloqueio rápido; fora do navegador ele não carrega
const api = vi.hoisted(() => ({
	prelogin: vi.fn(), token: vi.fn(), sync: vi.fn(), refresh: vi.fn(),
	createCipher: vi.fn(), updateCipher: vi.fn(), trashCipher: vi.fn(), restoreCipher: vi.fn(), deleteCipher: vi.fn(),
	createFolder: vi.fn(), updateFolder: vi.fn(), deleteFolder: vi.fn(),
	createAttachment: vi.fn(), uploadAttachment: vi.fn(), downloadAttachment: vi.fn(), deleteAttachment: vi.fn(),
}))
vi.mock('../../src/api/proxyTransport', () => api)
import { useSession } from '../../src/stores/session'
import { useVault } from '../../src/stores/vault'

const base = { organizationId: null, folderId: null, favorite: false, reprompt: 0, notes: null, revisionDate: 'r1', deletedDate: null, fields: [] }
const sshItem = { ...base, id: 'ssh1', type: 5, name: E('Servidor git'), sshKey: { privateKey: E('PRIVADA'), publicKey: E('ssh-ed25519 AAAA'), keyFingerprint: E('SHA256:xyz') } }
const login = { ...base, id: 'l1', type: 1, name: E('GitHub'), login: { username: E('u'), password: E('p'), totp: null, uris: [] } }
const future = { ...base, id: 'f1', type: 6, name: E('Conta bancária') } // tipo ainda não suportado

describe('chaves SSH (tipo 5) na sessão', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		for (const f of Object.values(api)) f.mockReset()
		api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
		api.token.mockResolvedValue({ Key: encWith(userKey, stretched), access_token: 'tok', refresh_token: 'r', expires_in: 3600 })
		api.sync.mockResolvedValue({ ciphers: [sshItem, login, future], folders: [], profile: { id: UID } })
	})

	it('o item aparece decifrado e os tipos ainda não suportados continuam indisponíveis, sem derrubar o login', async () => {
		const s = useSession(); await s.login(EMAIL, PW)
		const v = useVault()
		expect(s.unlocked).toBe(true)
		const ssh = v.items.find((i) => i.id === 'ssh1')!
		expect(ssh).toMatchObject({ name: 'Servidor git', readOnly: true, sshKey: { privateKey: 'PRIVADA', publicKey: 'ssh-ed25519 AAAA', keyFingerprint: 'SHA256:xyz' } })
		expect(ssh.unavailable).toBeUndefined()
		expect(v.items.find((i) => i.id === 'f1')!.unavailable).toMatch(/Item type 6 is not supported/)
	})

	it('o filtro por tipo 5 mostra só as chaves SSH', async () => {
		await useSession().login(EMAIL, PW)
		const v = useVault(); v.typeFilter = 5
		expect(v.filtered.map((i) => i.id)).toEqual(['ssh1'])
	})

	it('nenhuma escrita sai para uma chave SSH: editar, favoritar, lixeira, anexar e excluir são recusados', async () => {
		const s = await (async () => { const x = useSession(); await x.login(EMAIL, PW); return x })()
		const d = { type: 5, name: 'x', notes: '', favorite: true, folderId: null, fields: [] }
		await expect(s.saveCipher(d as never, 'ssh1')).rejects.toThrow(/SSH keys are read-only/)
		await expect(s.trashCipher('ssh1')).rejects.toThrow(/SSH keys are read-only/)
		await expect(s.addAttachment('ssh1', 'a', new Uint8Array(3))).rejects.toThrow(/SSH keys are read-only/)
		await expect(s.removeAttachment('ssh1', 'qualquer')).rejects.toThrow(/SSH keys are read-only/)
		await expect(s.deleteCipherForever('ssh1')).rejects.toThrow()
		for (const f of [api.createCipher, api.updateCipher, api.trashCipher, api.restoreCipher, api.deleteCipher, api.createAttachment, api.uploadAttachment, api.deleteAttachment]) expect(f).not.toHaveBeenCalled()
	})

	it('itens de login continuam editáveis ao lado das chaves SSH', async () => {
		api.updateCipher.mockImplementation(async (_t: string, _id: string, body: Record<string, unknown>) => ({ ...login, ...body, revisionDate: 'r2' }))
		const s = useSession(); await s.login(EMAIL, PW)
		const dec = useVault().items.find((i) => i.id === 'l1')!
		const saved = await s.saveCipher({ type: 1, name: 'GitHub 2', notes: '', favorite: false, folderId: null, login: { username: 'u', password: 'p', totp: '', uris: [] }, fields: [], revisionDate: dec.revisionDate } as never, 'l1')
		expect(saved.name).toBe('GitHub 2'); expect(api.updateCipher).toHaveBeenCalledOnce()
	})
})
