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
/** Arquivo de anexo como o Bitwarden o guarda: [2][iv][mac][dados]. */
const fileWith = (plain: Buffer, key: Buffer) => {
	const iv = randomBytes(16); const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(plain), c.final()])
	return new Uint8Array(Buffer.concat([Buffer.from([2]), iv, createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest(), ct]))
}
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
const orgKeyEnc = '4.' + publicEncrypt({ key: rsa.publicKey, oaepHash: 'sha1', padding: constants.RSA_PKCS1_OAEP_PADDING }, orgKey).toString('base64')
const privateKeyEnc = encWith(rsa.privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer, userKey)

const attKey = randomBytes(64)
const orgAttKey = randomBytes(64)
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null })) // a session.ts o usa no desbloqueio rápido; fora do navegador ele não carrega
const api = vi.hoisted(() => ({
	prelogin: vi.fn(), token: vi.fn(), sync: vi.fn(), refresh: vi.fn(),
	createCipher: vi.fn(), updateCipher: vi.fn(), trashCipher: vi.fn(), restoreCipher: vi.fn(), deleteCipher: vi.fn(),
	createFolder: vi.fn(), updateFolder: vi.fn(), deleteFolder: vi.fn(),
	createAttachment: vi.fn(), uploadAttachment: vi.fn(), downloadAttachment: vi.fn(), deleteAttachment: vi.fn(),
}))
vi.mock('../../src/api/proxyTransport', () => api)
import { VaultLockedError } from '../../src/api/errors'
import { decryptAttachmentFile, MAX_ATTACHMENT_BYTES } from '../../src/crypto/attachment'
import { symKeyFromBytes } from '../../src/crypto/symmetric'
import { useSession } from '../../src/stores/session'
import { useVault } from '../../src/stores/vault'

const login = (att: unknown[] = []) => ({ id: 'c1', type: 1, organizationId: null, name: encWith('GitHub', userKey), notes: null, revisionDate: 'r1', deletedDate: null, folderId: null, favorite: false, reprompt: 0, fields: [], login: { username: encWith('u', userKey), password: encWith('p', userKey), totp: null, uris: [] }, attachments: att })
const withFile = login([{ id: 'att00001aaaa', fileName: encWith('segredo.txt', userKey), key: encWith(attKey, userKey), size: '10', sizeName: '10 bytes' }])
const orgItem = { id: 'o1', type: 1, organizationId: 'org-1', collectionIds: [], name: encWith('Servidor', orgKey), notes: null, revisionDate: 'r', deletedDate: null, folderId: null, favorite: false, reprompt: 0, fields: [], login: { username: encWith('u', orgKey), password: encWith('p', orgKey), totp: null, uris: [] },
	attachments: [{ id: 'orgatt0001aa', fileName: encWith('plano.pdf', orgKey), key: encWith(orgAttKey, orgKey), size: '5', sizeName: '5 bytes' }] }
const trashed = { ...login(), id: 'c2', deletedDate: '2026-11-01T00:00:00Z' }
const syncData = (ciphers: unknown[]) => ({ profile: { id: UID, organizations: [{ id: 'org-1', name: 'Equipe', key: orgKeyEnc }] }, ciphers, folders: [], collections: [] })

async function logged(ciphers: unknown[]) {
	api.sync.mockResolvedValue(syncData(ciphers))
	const s = useSession(); await s.login(EMAIL, PW)
	return s
}

describe('anexos na sessão', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		for (const f of Object.values(api)) f.mockReset()
		api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
		api.token.mockResolvedValue({ Key: encWith(userKey, stretched), PrivateKey: privateKeyEnc, access_token: 'tok', refresh_token: 'r', expires_in: 3600 })
		api.createAttachment.mockResolvedValue({ attachmentId: 'newatt0001aa' })
		api.uploadAttachment.mockResolvedValue(undefined)
		api.deleteAttachment.mockResolvedValue({})
	})

	it('a lista mostra o nome decifrado e o tamanho dos anexos', async () => {
		await logged([withFile])
		expect(useVault().items[0].attachments).toEqual([{ id: 'att00001aaaa', name: 'segredo.txt', size: 10, sizeName: '10 bytes' }])
	})

	it('baixar: pede o arquivo cifrado e devolve o conteúdo decifrado com o nome', async () => {
		const s = await logged([withFile])
		api.downloadAttachment.mockResolvedValue(fileWith(Buffer.from('conteúdo do anexo'), attKey))
		const f = await s.downloadAttachment('c1', 'att00001aaaa')
		expect(api.downloadAttachment).toHaveBeenCalledWith('tok', 'c1', 'att00001aaaa')
		expect(f.name).toBe('segredo.txt'); expect(new TextDecoder().decode(f.data)).toBe('conteúdo do anexo')
	})

	it('baixar de item de organização usa a chave da organização (leitura permitida)', async () => {
		const s = await logged([orgItem])
		api.downloadAttachment.mockResolvedValue(fileWith(Buffer.from('plano secreto'), orgAttKey))
		const f = await s.downloadAttachment('o1', 'orgatt0001aa')
		expect(f.name).toBe('plano.pdf'); expect(new TextDecoder().decode(f.data)).toBe('plano secreto')
	})

	it('arquivo adulterado no servidor não é entregue (MAC)', async () => {
		const s = await logged([withFile])
		const bad = fileWith(Buffer.from('x'), attKey); bad[bad.length - 1] ^= 1
		api.downloadAttachment.mockResolvedValue(bad)
		await expect(s.downloadAttachment('c1', 'att00001aaaa')).rejects.toThrow('Invalid MAC')
	})

	it('anexo inexistente é recusado sem chamar o servidor', async () => {
		const s = await logged([withFile])
		await expect(s.downloadAttachment('c1', 'naoexiste00')).rejects.toThrow(/Attachment not found/)
		await expect(s.downloadAttachment('nao-existe', 'att00001aaaa')).rejects.toThrow(/Attachment not found/)
		expect(api.downloadAttachment).not.toHaveBeenCalled()
	})

	it('bloquear durante o download descarta o conteúdo', async () => {
		const s = await logged([withFile])
		let release!: (b: Uint8Array) => void
		api.downloadAttachment.mockReturnValue(new Promise<Uint8Array>((r) => { release = r }))
		const p = s.downloadAttachment('c1', 'att00001aaaa'); const rejected = expect(p).rejects.toBeInstanceOf(VaultLockedError)
		await Promise.resolve(); await Promise.resolve()
		s.lock()
		release(fileWith(Buffer.from('x'), attKey))
		await rejected
	})

	it('anexar: cifra chave, nome e arquivo; envia em duas etapas e ressincroniza', async () => {
		const s = await logged([login()])
		api.sync.mockResolvedValue(syncData([withFile]))
		await s.addAttachment('c1', 'relatório.pdf', new TextEncoder().encode('conteúdo do relatório'))
		const [token, cipherId, meta] = api.createAttachment.mock.calls[0]
		expect(token).toBe('tok'); expect(cipherId).toBe('c1')
		expect(JSON.stringify(meta)).not.toContain('relatório')
		expect(meta).toMatchObject({ adminRequest: false, fileSize: expect.any(Number) })
		const [, upId, attId, file] = api.uploadAttachment.mock.calls[0]
		expect(upId).toBe('c1'); expect(attId).toBe('newatt0001aa'); expect(file.length).toBe(meta.fileSize)
		// O que foi enviado abre com a chave do anexo que acompanha o pedido, e só com ela.
		const back = await decryptAttachmentFile({ key: meta.key }, symKeyFromBytes(userKey), file)
		expect(new TextDecoder().decode(back)).toBe('conteúdo do relatório')
		expect(api.sync).toHaveBeenCalledTimes(2) // login + ressincronização
		expect(useVault().items[0].attachments).toHaveLength(1)
	})

	it('anexar em item de organização, na lixeira ou grande demais é recusado antes de qualquer envio', async () => {
		const s = await logged([orgItem, trashed, login()])
		await expect(s.addAttachment('o1', 'a', new Uint8Array(3))).rejects.toThrow(/read-only/i)
		await expect(s.addAttachment('c2', 'a', new Uint8Array(3))).rejects.toThrow(/trash/i)
		await expect(s.addAttachment('c1', 'a', new Uint8Array(MAX_ATTACHMENT_BYTES + 1))).rejects.toThrow(/too large/i)
		await expect(s.addAttachment('inexistente', 'a', new Uint8Array(3))).rejects.toThrow()
		expect(api.createAttachment).not.toHaveBeenCalled(); expect(api.uploadAttachment).not.toHaveBeenCalled()
	})

	it('remover: exige o anexo no item, apaga no servidor e ressincroniza; item de organização é recusado', async () => {
		const s = await logged([withFile, orgItem])
		await expect(s.removeAttachment('o1', 'orgatt0001aa')).rejects.toThrow(/read-only/i)
		await expect(s.removeAttachment('c1', 'outro000000')).rejects.toThrow(/Attachment not found/)
		expect(api.deleteAttachment).not.toHaveBeenCalled()
		api.sync.mockResolvedValue(syncData([login(), orgItem]))
		await s.removeAttachment('c1', 'att00001aaaa')
		expect(api.deleteAttachment).toHaveBeenCalledWith('tok', 'c1', 'att00001aaaa')
		expect(useVault().items.find((i) => i.id === 'c1')!.attachments).toBeUndefined()
	})

	it('bloqueado: nenhuma operação de anexo acontece', async () => {
		const s = await logged([withFile])
		s.lock()
		await expect(s.downloadAttachment('c1', 'att00001aaaa')).rejects.toBeInstanceOf(VaultLockedError)
		await expect(s.addAttachment('c1', 'a', new Uint8Array(1))).rejects.toBeInstanceOf(VaultLockedError)
		await expect(s.removeAttachment('c1', 'att00001aaaa')).rejects.toBeInstanceOf(VaultLockedError)
	})
})
