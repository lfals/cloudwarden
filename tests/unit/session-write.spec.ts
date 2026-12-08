// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'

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
}))
vi.mock('../../src/api/proxyTransport', () => api)
import { StaleItemError } from '../../src/api/errors'
import { useSession } from '../../src/stores/session'
import { useVault } from '../../src/stores/vault'

const server = (over: Record<string, unknown> = {}) => ({
	id: 'item-1', type: 1, organizationId: null, folderId: null, favorite: false, reprompt: 0,
	name: E('Original'), notes: null, revisionDate: 'rev-1', deletedDate: null,
	login: { username: E('u'), password: E('p1'), totp: null, uris: [] }, fields: [], ...over,
})
const draft = (over = {}) => ({ type: 1, name: 'Novo', notes: '', favorite: false, folderId: null, login: { username: 'user', password: 'SENHA-SECRETA', totp: '', uris: ['https://a.com'] }, fields: [], ...over })

async function logged(ciphers: unknown[] = [server()], folders: unknown[] = []) {
	api.sync.mockResolvedValue({ ciphers, folders, profile: { id: UID } })
	const s = useSession(); await s.login(EMAIL, PW)
	return s
}

describe('escrita na sessão', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		for (const f of Object.values(api)) f.mockReset()
		api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
		api.token.mockResolvedValue({ Key: encWith(userKey, stretched), access_token: 'tok', refresh_token: 'r', expires_in: 3600 })
	})

	it('criar: o pedido não leva nada em claro, leva encryptedFor e a lista é atualizada com a resposta', async () => {
		const s = await logged([])
		api.createCipher.mockImplementation(async (_t: string, body: Record<string, unknown>) => ({ ...body, id: 'novo-id', revisionDate: 'rev-9', deletedDate: null }))
		const dec = await s.saveCipher(draft())
		const [tok, body] = api.createCipher.mock.calls[0]
		expect(tok).toBe('tok'); expect(JSON.stringify(body)).not.toMatch(/SENHA-SECRETA|https:\/\/a\.com|Novo/)
		expect(body.encryptedFor).toBe(UID)
		expect(dec).toMatchObject({ id: 'novo-id', name: 'Novo', login: { password: 'SENHA-SECRETA' } })
		expect(useVault().items.map((i) => i.id)).toEqual(['novo-id']); expect(s.itemCount).toBe(1)
	})
	it('editar: envia a revisão que o usuário viu e guarda a nova revisão da resposta', async () => {
		const s = await logged()
		api.updateCipher.mockImplementation(async (_t: string, id: string, body: Record<string, unknown>) => ({ ...body, id, revisionDate: 'rev-2', deletedDate: null }))
		const d = { ...draft({ name: 'Editado' }) }
		await s.saveCipher(d, 'item-1')
		const [, id, body] = api.updateCipher.mock.calls[0]
		expect(id).toBe('item-1'); expect(body.lastKnownRevisionDate).toBe('rev-1')
		expect(useVault().rawOf('item-1')).toMatchObject({ revisionDate: 'rev-2' })
		// a segunda edição usa a revisão nova (senão daria conflito no servidor)
		await s.saveCipher(d, 'item-1')
		expect(api.updateCipher.mock.calls[1][2].lastKnownRevisionDate).toBe('rev-2')
	})
	it('editar guarda a senha anterior no histórico quando ela muda', async () => {
		const s = await logged()
		api.updateCipher.mockImplementation(async (_t: string, id: string, body: Record<string, unknown>) => ({ ...body, id, revisionDate: 'r' }))
		await s.saveCipher(draft(), 'item-1') // senha p1 → SENHA-SECRETA
		const hist = api.updateCipher.mock.calls[0][2].passwordHistory as { password: string }[]
		expect(hist).toHaveLength(1)
	})
	it('conflito de revisão: ressincroniza, entrega a versão atual e propaga StaleItemError', async () => {
		const s = await logged()
		api.updateCipher.mockRejectedValue(new StaleItemError())
		api.sync.mockResolvedValue({ ciphers: [server({ name: E('Editado no celular'), revisionDate: 'rev-7' })], folders: [], profile: { id: UID } })
		await expect(s.saveCipher(draft(), 'item-1')).rejects.toBeInstanceOf(StaleItemError)
		expect(useVault().items[0].name).toBe('Editado no celular')
		expect(useVault().rawOf('item-1')).toMatchObject({ revisionDate: 'rev-7' })
	})
	it('editar item inexistente falha sem chamar o servidor', async () => {
		const s = await logged()
		await expect(s.saveCipher(draft(), 'nao-existe')).rejects.toThrow(/not found/)
		expect(api.updateCipher).not.toHaveBeenCalled()
	})
	it('lixeira e restaurar ressincronizam (a revisão muda no servidor)', async () => {
		const s = await logged()
		api.trashCipher.mockResolvedValue({})
		api.sync.mockResolvedValue({ ciphers: [server({ deletedDate: '2026-11-27T00:00:00Z', revisionDate: 'rev-3' })], folders: [], profile: { id: UID } })
		await s.trashCipher('item-1')
		expect(api.trashCipher).toHaveBeenCalledWith('tok', 'item-1')
		expect(useVault().items[0].deletedDate).not.toBeNull(); expect(s.itemCount).toBe(0)
		api.restoreCipher.mockResolvedValue({})
		api.sync.mockResolvedValue({ ciphers: [server({ revisionDate: 'rev-4' })], folders: [], profile: { id: UID } })
		await s.restoreCipher('item-1')
		expect(useVault().items[0].deletedDate).toBeNull(); expect(s.itemCount).toBe(1)
	})
	it('excluir definitivamente verifica a lixeira antes de remover', async () => {
		const s = await logged([server({ deletedDate: 'ontem' })])
		api.deleteCipher.mockResolvedValue({})
		const before = api.sync.mock.calls.length
		await s.deleteCipherForever('item-1')
		expect(useVault().items).toHaveLength(0); expect(api.sync.mock.calls.length).toBe(before + 1)
	})
	it('restauração em outro cliente impede a exclusão definitiva', async () => {
		const s = await logged([server({ deletedDate: 'ontem' })])
		api.sync.mockResolvedValue({ ciphers: [server()], folders: [] })
		await expect(s.deleteCipherForever('item-1')).rejects.toThrow(/trash/)
		expect(api.deleteCipher).not.toHaveBeenCalled()
	})
	it('rascunho da revisão anterior não sobrescreve a versão atualizada', async () => {
		const s = await logged()
		const d = { ...draft(), revisionDate: 'rev-1' }
		api.sync.mockResolvedValue({ ciphers: [server({ revisionDate: 'rev-2' })] })
		await s.refreshVault()
		await expect(s.saveCipher(d, 'item-1')).rejects.toBeInstanceOf(StaleItemError)
		expect(api.updateCipher).not.toHaveBeenCalled()
	})
	it('confirma a senha mestra localmente e invalida a confirmação após o bloqueio', async () => {
		const s = await logged()
		expect(await s.verifyPassword('incorreta')).toBe(false)
		expect(await s.verifyPassword(PW)).toBe(true)
		const pending = s.verifyPassword(PW)
		s.lock()
		expect(await pending).toBe(false)
		expect(api.token).toHaveBeenCalledTimes(1)
	})
	it('bloqueio durante a cifragem impede o envio', async () => {
		const s = await logged([])
		const pending = s.saveCipher(draft())
		await Promise.resolve()
		s.lock()
		await expect(pending).rejects.toThrow(/locked/i)
		expect(api.createCipher).not.toHaveBeenCalled()
	})
	it('pastas: criar e renomear cifram o nome; excluir ressincroniza e limpa o filtro', async () => {
		const s = await logged()
		api.createFolder.mockResolvedValue({}); api.updateFolder.mockResolvedValue({}); api.deleteFolder.mockResolvedValue({})
		api.sync.mockResolvedValue({ ciphers: [server()], folders: [{ id: 'f1', name: E('Trabalho') }], profile: { id: UID } })
		await s.saveFolder('  Trabalho  ')
		expect(JSON.stringify(api.createFolder.mock.calls[0][1])).not.toContain('Trabalho')
		expect(useVault().folders).toEqual([{ id: 'f1', name: 'Trabalho' }])
		await s.saveFolder('Renomeada', 'f1'); expect(api.updateFolder.mock.calls[0][1]).toBe('f1')
		useVault().folderFilter = 'f1'
		api.sync.mockResolvedValue({ ciphers: [server()], folders: [], profile: { id: UID } })
		await s.deleteFolder('f1'); expect(useVault().folderFilter).toBeNull(); expect(useVault().folders).toHaveLength(0)
	})
	it('refreshVault mantém a seleção quando o item ainda existe', async () => {
		const s = await logged(); useVault().selectedId = 'item-1'
		await s.refreshVault(); expect(useVault().selectedId).toBe('item-1')
		api.sync.mockResolvedValue({ ciphers: [], folders: [], profile: { id: UID } })
		await s.refreshVault(); expect(useVault().selectedId).toBeNull()
	})
	it('bloqueado: nenhuma escrita acontece', async () => {
		const s = useSession()
		for (const op of [() => s.saveCipher(draft()), () => s.trashCipher('x'), () => s.restoreCipher('x'), () => s.deleteCipherForever('x'), () => s.saveFolder('x'), () => s.deleteFolder('x'), () => s.refreshVault()]) {
			await expect(op()).rejects.toThrow(/locked/i)
		}
		for (const f of [api.createCipher, api.updateCipher, api.trashCipher, api.restoreCipher, api.deleteCipher, api.createFolder, api.updateFolder, api.deleteFolder]) expect(f).not.toHaveBeenCalled()
	})
	it('bloquear no meio da criação: o resultado é descartado e nada entra na lista', async () => {
		const s = await logged([])
		let release!: (v: unknown) => void
		api.createCipher.mockImplementation(() => new Promise((r) => { release = r }))
		const p = s.saveCipher(draft()); const rejected = expect(p).rejects.toThrow(/locked/i)
		await vi.waitFor(() => expect(api.createCipher).toHaveBeenCalled())
		s.lock(); release({ id: 'x', type: 1, name: E('N'), login: {}, fields: [] })
		await rejected
		expect(useVault().items).toHaveLength(0)
	})
})
