// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { constants, createCipheriv, createHmac, generateKeyPairSync, pbkdf2Sync, publicEncrypt, randomBytes } from 'node:crypto'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const EMAIL = 'a@b.c'; const PW = 'senha-teste-123'; const UID = '5bb6c81e-e311-4e14-b508-d81f3f9701b7'
const mk = pbkdf2Sync(PW, EMAIL, 100_000, 32, 'sha256')
const expand = (i: string) => createHmac('sha256', mk).update(Buffer.concat([Buffer.from(i), Buffer.from([1])])).digest()
const stretched = Buffer.concat([expand('enc'), expand('mac')])
const userKey = randomBytes(64)
const orgKey = randomBytes(64)
const encWith = (v: string | Buffer, key: Buffer) => {
	const iv = randomBytes(16); const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(typeof v === 'string' ? Buffer.from(v) : v), c.final()])
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest('base64')}`
}
const U = (v: string) => encWith(v, userKey)
const O = (v: string) => encWith(v, orgKey)
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
const privateKeyEnc = encWith(rsa.privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer, userKey)
const orgKeyEnc = '4.' + publicEncrypt({ key: rsa.publicKey, oaepHash: 'sha1', padding: constants.RSA_PKCS1_OAEP_PADDING }, orgKey).toString('base64')

vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null })) // a session.ts o usa no desbloqueio rápido; fora do navegador ele não carrega
const api = vi.hoisted(() => ({
	prelogin: vi.fn(), token: vi.fn(), sync: vi.fn(), refresh: vi.fn(),
	createCipher: vi.fn(), updateCipher: vi.fn(), trashCipher: vi.fn(), restoreCipher: vi.fn(), deleteCipher: vi.fn(),
	createFolder: vi.fn(), updateFolder: vi.fn(), deleteFolder: vi.fn(),
}))
vi.mock('../../src/api/proxyTransport', () => api)
import { useSession } from '../../src/stores/session'
import { useVault } from '../../src/stores/vault'

const personal = { id: 'p1', type: 2, organizationId: null, name: U('Minha nota'), notes: null, revisionDate: 'r', deletedDate: null, folderId: null, favorite: false, reprompt: 0, fields: [], secureNote: { type: 0 } }
const orgItem = { id: 'o1', type: 1, organizationId: 'org-1', collectionIds: ['col-1'], name: O('Servidor de produção'), notes: O('nota da equipe'), revisionDate: 'r', deletedDate: null, folderId: null, favorite: false, reprompt: 0, fields: [], login: { username: O('deploy'), password: O('senha-da-org'), totp: null, uris: [] } }
const syncData = (over: Record<string, unknown> = {}) => ({
	profile: { id: UID, organizations: [{ id: 'org-1', name: 'Equipe de teste', key: orgKeyEnc, enabled: true, status: 2 }] },
	ciphers: [personal, orgItem], folders: [], collections: [{ id: 'col-1', organizationId: 'org-1', name: O('Infraestrutura') }], ...over,
})

describe('itens de organização na sessão', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		for (const f of Object.values(api)) f.mockReset()
		api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
		api.token.mockResolvedValue({ Key: encWith(userKey, stretched), PrivateKey: privateKeyEnc, access_token: 'tok', refresh_token: 'r', expires_in: 3600 })
		api.sync.mockResolvedValue(syncData())
	})

	it('login decifra os itens da organização, as coleções e lista a organização', async () => {
		const s = useSession(); await s.login(EMAIL, PW)
		const v = useVault()
		expect(v.organizations).toEqual([{ id: 'org-1', name: 'Equipe de teste' }])
		expect(v.collections).toEqual([{ id: 'col-1', organizationId: 'org-1', name: 'Infraestrutura' }])
		const o = v.items.find((i) => i.id === 'o1')!
		expect(o).toMatchObject({ name: 'Servidor de produção', readOnly: true, organizationName: 'Equipe de teste', login: { password: 'senha-da-org' } })
		expect(o.unavailable).toBeUndefined()
		expect(v.items.find((i) => i.id === 'p1')!.name).toBe('Minha nota')
	})

	it('a chave privada pode vir do perfil do sync quando a resposta do token não a traz', async () => {
		api.token.mockResolvedValue({ Key: encWith(userKey, stretched), access_token: 'tok', refresh_token: 'r', expires_in: 3600 })
		api.sync.mockResolvedValue(syncData({ profile: { id: UID, privateKey: privateKeyEnc, organizations: [{ id: 'org-1', name: 'Equipe de teste', key: orgKeyEnc }] } }))
		await useSession().login(EMAIL, PW)
		expect(useVault().items.find((i) => i.id === 'o1')!.name).toBe('Servidor de produção')
	})

	it('sem a chave privada, o login funciona e os itens da organização ficam indisponíveis', async () => {
		api.token.mockResolvedValue({ Key: encWith(userKey, stretched), PrivateKey: null, access_token: 'tok', refresh_token: 'r', expires_in: 3600 })
		const s = useSession(); await s.login(EMAIL, PW)
		expect(s.unlocked).toBe(true)
		expect(useVault().items.find((i) => i.id === 'o1')!.unavailable).toMatch(/organization key/i)
		expect(useVault().items.find((i) => i.id === 'p1')!.name).toBe('Minha nota')
	})

	it('sem organizações no perfil, a chave privada nem é importada e itens pessoais funcionam', async () => {
		api.sync.mockResolvedValue(syncData({ profile: { id: UID }, ciphers: [personal], collections: [] }))
		await useSession().login(EMAIL, PW)
		expect(useVault().organizations).toEqual([]); expect(useVault().items).toHaveLength(1)
	})

	it('escrita em item de organização é recusada antes de qualquer chamada ao servidor', async () => {
		const s = useSession(); await s.login(EMAIL, PW)
		const d = { type: 1, name: 'x', notes: '', favorite: false, folderId: null, login: { username: 'u', password: 'p', totp: '', uris: [] }, fields: [] }
		await expect(s.saveCipher(d as never, 'o1')).rejects.toThrow(/read-only/i)
		await expect(s.trashCipher('o1')).rejects.toThrow(/read-only/i)
		await expect(s.deleteCipherForever('o1')).rejects.toThrow()
		for (const f of [api.createCipher, api.updateCipher, api.trashCipher, api.restoreCipher, api.deleteCipher]) expect(f).not.toHaveBeenCalled()
	})

	it('itens pessoais continuam editáveis com organizações presentes', async () => {
		api.updateCipher.mockImplementation(async (_t: string, _id: string, body: Record<string, unknown>) => ({ ...personal, ...body, revisionDate: 'r2' }))
		const s = useSession(); await s.login(EMAIL, PW)
		const dec = useVault().items.find((i) => i.id === 'p1')!
		const saved = await s.saveCipher({ type: 2, name: 'Renomeada', notes: '', favorite: false, folderId: null, fields: [], revisionDate: dec.revisionDate } as never, 'p1')
		expect(saved.name).toBe('Renomeada'); expect(api.updateCipher).toHaveBeenCalledOnce()
	})

	it('ressincronizar mantém as organizações; bloquear limpa tudo', async () => {
		const s = useSession(); await s.login(EMAIL, PW)
		await s.refreshVault()
		expect(useVault().items.find((i) => i.id === 'o1')!.name).toBe('Servidor de produção')
		s.lock()
		expect(useVault().organizations).toEqual([]); expect(useVault().collections).toEqual([]); expect(useVault().items).toEqual([])
	})

	it('o filtro por organização mostra só os itens dela e some se a organização some', async () => {
		const s = useSession(); await s.login(EMAIL, PW)
		const v = useVault()
		v.orgFilter = 'org-1'
		expect(v.filtered.map((i) => i.id)).toEqual(['o1'])
		api.sync.mockResolvedValue(syncData({ profile: { id: UID, organizations: [] }, ciphers: [personal], collections: [] }))
		await s.refreshVault()
		expect(v.orgFilter).toBeNull(); expect(v.filtered.map((i) => i.id)).toEqual(['p1'])
	})
})
