// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { IDBFactory } from 'fake-indexeddb'
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'

const EMAIL = 'pessoa@exemplo.com'
const PW = 'senha-teste-123'
const mk = pbkdf2Sync(PW, EMAIL, 100_000, 32, 'sha256')
const expand = (i: string) => createHmac('sha256', mk).update(Buffer.concat([Buffer.from(i), Buffer.from([1])])).digest()
const userKey = randomBytes(64)
function encType2(buf: Buffer, key: Buffer) {
	const iv = randomBytes(16); const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(buf), c.final()])
	const mac = createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest()
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${mac.toString('base64')}`
}
const wrapped = encType2(userKey, Buffer.concat([expand('enc'), expand('mac')]))
const name = (v: string) => encType2(Buffer.from(v), userKey)

const api = vi.hoisted(() => ({ prelogin: vi.fn(), token: vi.fn(), sync: vi.fn(), refresh: vi.fn(), sendEmailCode: vi.fn() }))
const nc = vi.hoisted(() => ({ uid: 'alice' as string | null }))
const policy = vi.hoisted(() => ({ allowed: true }))
vi.mock('../../src/api/proxyTransport', () => api)
vi.mock('../../src/api/quickUnlockPolicy', () => ({ quickUnlockAllowed: () => policy.allowed }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => (nc.uid ? { uid: nc.uid } : null) }))

import { LoginCancelledError, QuickUnlockDisabledError, VaultLockedError } from '../../src/api/errors'
import { createPasskey, passkeySupported, PrfUnsupportedError } from '../../src/api/passkey'
import { deleteRecord, findRecord, putRecord, type QuickRecord } from '../../src/api/quickUnlockStore'
import { useSession } from '../../src/stores/session'
import { useVault } from '../../src/stores/vault'

/** Autenticador de mentira: o PRF é um HMAC(segredo da credencial, salt), estável como o de verdade. */
const authenticator = {
	secrets: new Map<string, Buffer>(),
	outputs: [] as Uint8Array[],
	prfEnabled: true,
	create: vi.fn(),
	get: vi.fn(),
	reset() {
		this.secrets.clear(); this.outputs = []; this.prfEnabled = true
		this.create.mockReset().mockImplementation(async () => {
			const id = new Uint8Array(randomBytes(16))
			this.secrets.set(Buffer.from(id).toString('hex'), randomBytes(32))
			return { rawId: id.buffer, getClientExtensionResults: () => ({ prf: { enabled: this.prfEnabled } }) }
		})
		this.get.mockReset().mockImplementation(async ({ publicKey }) => {
			const secret = this.secrets.get(Buffer.from(publicKey.allowCredentials[0].id).toString('hex'))
			if (!secret) throw notAllowed()
			const out = new Uint8Array(createHmac('sha256', secret).update(publicKey.extensions.prf.eval.first).digest())
			const first = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength)
			this.outputs.push(new Uint8Array(first))
			return { getClientExtensionResults: () => ({ prf: { results: { first } } }) }
		})
	},
}
const notAllowed = () => Object.assign(new Error('cancelado'), { name: 'NotAllowedError' })

const syncData = () => ({
	profile: { id: 'user-1', email: EMAIL, key: wrapped },
	ciphers: [{ id: 'item-1', type: 2, name: name('Nota'), secureNote: { type: 0 }, folderId: 'folder-1' }],
	folders: [{ id: 'folder-1', name: name('Pasta') }],
})

/** Todo o conteúdo do IndexedDB como texto, com os bytes decodificados. */
async function dump(): Promise<string> {
	const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open('cloudwarden'); r.onsuccess = () => resolve(r.result) })
	const all = await new Promise<Record<string, unknown>[]>((resolve) => { const r = db.transaction('quickUnlock').objectStore('quickUnlock').getAll(); r.onsuccess = () => resolve(r.result) })
	db.close()
	return all.map((rec) => Object.values(rec).map((v) => v instanceof Uint8Array
		? [Buffer.from(v).toString('latin1'), Buffer.from(v).toString('base64'), Buffer.from(v).toString('hex')].join(' ') : String(v)).join(' ')).join('\n')
}

async function loggedIn() {
	const session = useSession()
	await session.login(EMAIL, PW)
	return session
}
async function enabled() {
	const session = await loggedIn()
	const finish = await session.prepareQuickUnlock(PW)
	await finish!()
	return session
}

beforeEach(() => {
	setActivePinia(createPinia())
	nc.uid = 'alice'
	policy.allowed = true
	authenticator.reset()
	vi.stubGlobal('indexedDB', new IDBFactory())
	vi.stubGlobal('isSecureContext', true)
	vi.stubGlobal('location', { hostname: 'nuvem.exemplo.com' })
	vi.stubGlobal('navigator', { credentials: { create: authenticator.create, get: authenticator.get } })
	vi.stubGlobal('PublicKeyCredential', { getClientCapabilities: async () => ({ 'extension:prf': true }) })
	api.prelogin.mockReset().mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
	api.token.mockReset().mockResolvedValue({ Key: wrapped, access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 3600 })
	api.refresh.mockReset().mockResolvedValue({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
	api.sync.mockReset().mockImplementation(async () => syncData())
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('suporte do navegador', () => {
	it('aceita contexto seguro com PRF anunciado', async () => {
		expect(await passkeySupported()).toBe(true)
	})
	it('aceita quando o navegador não lista o PRF (Safari)', async () => {
		vi.stubGlobal('PublicKeyCredential', { getClientCapabilities: async () => ({ passkeyPlatformAuthenticator: true }) })
		expect(await passkeySupported()).toBe(true)
	})
	it.each([
		['contexto inseguro', 'isSecureContext', false],
		['sem PublicKeyCredential', 'PublicKeyCredential', undefined],
		['sem getClientCapabilities', 'PublicKeyCredential', {}],
		['sem PRF', 'PublicKeyCredential', { getClientCapabilities: async () => ({ 'extension:prf': false }) }],
		['sem IndexedDB', 'indexedDB', undefined],
		['host por IP', 'location', { hostname: '192.168.0.10' }],
		['host IPv6', 'location', { hostname: '[::1]' }],
	])('%s: não oferece', async (_label, global, value) => {
		vi.stubGlobal(global, value)
		expect(await passkeySupported()).toBe(false)
		expect(await useSession().quickUnlockFor(EMAIL)).toBeNull()
	})
	it('IndexedDB que falha ao abrir não quebra a tela', async () => {
		vi.stubGlobal('indexedDB', { open: () => { throw new Error('bloqueado') } })
		await expect(useSession().quickUnlockFor(EMAIL)).resolves.toBeNull()
	})
})

describe('nome do método no botão', () => {
	const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
	const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
	const APPLE = 'fbfc3007154e4ecc8c0b6e020557d7bd'
	const HELLO = '08987058cadc4b81b6e130de50dcbe96'
	const BITWARDEN = 'd548826e79b4db40a3d811116f7e8349'

	async function kindOf(attachment: string, aaguid: string, userAgent: string, transports = ['internal'], maxTouchPoints = 0) {
		const data = new Uint8Array(60)
		data.set(Buffer.from(aaguid, 'hex'), 37)
		const create = async () => ({
			rawId: new Uint8Array(16).buffer,
			authenticatorAttachment: attachment,
			response: { getAuthenticatorData: () => data.buffer, getTransports: () => transports },
			getClientExtensionResults: () => ({ prf: { enabled: true } }),
		})
		vi.stubGlobal('navigator', { userAgent, maxTouchPoints, credentials: { create } })
		return (await createPasskey(EMAIL, new AbortController().signal)).kind
	}

	it.each([
		['Senhas no Mac', 'platform', APPLE, MAC, ['internal', 'hybrid'], 0, 'touchId'],
		['Senhas no iPad', 'platform', APPLE, MAC, ['internal'], 5, 'appleBiometrics'],
		['Senhas no iPhone', 'platform', APPLE, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', ['internal'], 5, 'appleBiometrics'],
		['Windows Hello', 'platform', HELLO, WINDOWS, ['internal'], 0, 'windowsHello'],
		['chave USB', 'cross-platform', '0'.repeat(32), WINDOWS, ['usb'], 0, 'securityKey'],
		['Bitwarden no Mac', 'platform', BITWARDEN, MAC, ['internal'], 0, undefined],
		['AAGUID omitido', 'platform', '0'.repeat(32), MAC, ['internal'], 0, undefined],
		['iPhone por QR code', 'cross-platform', APPLE, WINDOWS, ['hybrid', 'internal'], 0, undefined],
	])('%s', async (_label, attachment, aaguid, userAgent, transports, touch, kind) => {
		expect(await kindOf(attachment, aaguid, userAgent, transports, touch)).toBe(kind)
	})

	it('navegador sem os dados da credencial fica com o nome genérico', async () => {
		await enabled()
		expect((await findRecord(EMAIL, true))!.kind).toBeUndefined()
	})
})

describe('desligado pelo administrador', () => {
	it('não oferece e apaga os registros deste usuário, mas não os de outro', async () => {
		const session = await enabled()
		const mine = (await findRecord(EMAIL, true))!
		await putRecord({ ...mine, owner: 'outro-usuario' })
		policy.allowed = false
		expect(await session.quickUnlockFor(EMAIL)).toBeNull()
		expect(await findRecord(EMAIL, true)).toBeNull()
		expect((await dump()).includes('outro-usuario')).toBe(true)
		policy.allowed = true
		expect(await session.quickUnlockFor(EMAIL)).toBeNull() // religar não traz o registro de volta
	})
	it('não deixa ativar', async () => {
		const session = await loggedIn()
		const finish = await session.prepareQuickUnlock(PW)
		policy.allowed = false
		await expect(finish!()).rejects.toThrow()
		expect(authenticator.create).not.toHaveBeenCalled()
		expect(await findRecord(EMAIL, true)).toBeNull()
	})
})

describe('ativar', () => {
	it('senha errada: nem credencial nem registro', async () => {
		const session = await loggedIn()
		expect(await session.prepareQuickUnlock('errada')).toBeNull()
		expect(authenticator.create).not.toHaveBeenCalled()
		expect(await session.quickUnlockInfo()).toBeNull()
	})
	it('cofre bloqueado não ativa', async () => {
		expect(await useSession().prepareQuickUnlock(PW)).toBeNull()
	})
	it('cria a credencial com verificação do usuário, rp.id do host e PRF; depois avalia o PRF', async () => {
		const session = await enabled()
		const created = authenticator.create.mock.calls[0][0].publicKey
		expect(created.rp.id).toBe('nuvem.exemplo.com')
		expect(created.authenticatorSelection.userVerification).toBe('required')
		expect(created.extensions).toHaveProperty('prf')
		expect(created.challenge).toHaveLength(32)
		const asked = authenticator.get.mock.calls[0][0].publicKey
		expect(asked.userVerification).toBe('required')
		expect(asked.rpId).toBe('nuvem.exemplo.com')
		expect(asked.extensions.prf.eval.first).toHaveLength(32)
		expect(await session.quickUnlockInfo()).not.toBeNull()
	})
	it('o registro não contém chave do usuário, refresh token, e-mail nem UID em claro', async () => {
		nc.uid = EMAIL // há instalações em que o UID é o próprio e-mail
		await enabled()
		const text = await dump()
		expect(text).not.toBe('')
		for (const secret of [EMAIL, 'refresh-0', userKey.toString('latin1'), userKey.toString('base64'), userKey.toString('hex'),
			userKey.subarray(0, 32).toString('hex'), userKey.subarray(32).toString('hex')]) {
			expect(text).not.toContain(secret)
		}
		const record = await findRecord(EMAIL)
		expect(record).toMatchObject({ version: 1 })
		expect(Number.isNaN(Date.parse(record!.createdAt))).toBe(false)
	})
	it('autenticador sem PRF: erro claro e nada gravado', async () => {
		authenticator.prfEnabled = false
		const session = await loggedIn()
		const finish = await session.prepareQuickUnlock(PW)
		await expect(finish!()).rejects.toBeInstanceOf(PrfUnsupportedError)
		expect(await session.quickUnlockInfo()).toBeNull()
	})
	it('pedido do PRF cancelado: repetir reaproveita a credencial já criada', async () => {
		const session = await loggedIn()
		const finish = await session.prepareQuickUnlock(PW)
		authenticator.get.mockRejectedValueOnce(notAllowed())
		await expect(finish!()).rejects.toMatchObject({ name: 'NotAllowedError' })
		expect(await session.quickUnlockInfo()).toBeNull()
		await finish!()
		expect(authenticator.create).toHaveBeenCalledTimes(1)
		expect(await session.quickUnlockInfo()).not.toBeNull()
	})
	it('lock() com o pedido aberto: aborta e não grava', async () => {
		const session = await loggedIn()
		const finish = await session.prepareQuickUnlock(PW)
		authenticator.get.mockImplementationOnce(({ signal }) => new Promise((_resolve, reject) => {
			signal.addEventListener('abort', () => reject(Object.assign(new Error('abort'), { name: 'AbortError' })))
		}))
		const pending = finish!()
		await vi.waitFor(() => expect(authenticator.get).toHaveBeenCalled())
		session.lock()
		await expect(pending).rejects.toBeInstanceOf(VaultLockedError)
		expect(await findRecord(EMAIL)).toBeNull()
	})
	it('zera o segredo do PRF', async () => {
		let seen: ArrayBuffer | undefined
		const get = authenticator.get.getMockImplementation()!
		authenticator.get.mockImplementation(async (options) => {
			const result = await get(options)
			seen = result.getClientExtensionResults().prf.results.first
			return result
		})
		await enabled()
		expect(new Uint8Array(seen!).every((b) => b === 0)).toBe(true)
	})
})

describe('desbloquear', () => {
	async function lockedWithRecord() {
		const session = await enabled()
		session.lock()
		api.token.mockClear()
		return { session, record: (await session.quickUnlockFor(EMAIL))! }
	}
	const dropped = async (session: ReturnType<typeof useSession>) => {
		expect(session.quickDisabled).toBe(true)
		expect(await session.quickUnlockFor(EMAIL)).toBeNull()
	}
	const untouched = (session: ReturnType<typeof useSession>) => {
		expect(session.unlocked).toBe(false)
		expect(session.hasKey()).toBe(false)
		expect(useVault().items).toHaveLength(0)
	}

	it('reabre com itens e pastas, sem senha mestra, e mantém o reprompt funcionando', async () => {
		const { session, record } = await lockedWithRecord()
		await session.unlockWithPasskey(record)
		expect(session.unlocked).toBe(true)
		expect(useVault().items.map((i) => i.name)).toEqual(['Nota'])
		expect(useVault().folders.map((f) => f.name)).toEqual(['Pasta'])
		expect(session.accountEmail()).toBe(EMAIL)
		expect(api.refresh).toHaveBeenCalledWith('refresh-0')
		expect(api.sync).toHaveBeenLastCalledWith('access-1')
		expect(api.token).not.toHaveBeenCalled()
		expect(await session.verifyPassword(PW)).toBe(true)
		expect(await session.freshAccessToken()).toBe('access-1')
	})
	it('guarda o refresh token renovado para a próxima vez', async () => {
		const { session, record } = await lockedWithRecord()
		await session.unlockWithPasskey(record)
		session.lock()
		await session.unlockWithPasskey((await session.quickUnlockFor(EMAIL))!)
		expect(api.refresh).toHaveBeenLastCalledWith('refresh-1')
	})
	it('renovação no meio da sessão também é gravada', async () => {
		api.token.mockResolvedValue({ Key: wrapped, access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 1 })
		api.refresh.mockResolvedValue({ access_token: 'access-9', refresh_token: 'refresh-9', expires_in: 3600 })
		const session = await enabled()
		const before = (await findRecord(EMAIL))!.data
		await session.freshAccessToken()
		await vi.waitFor(async () => expect((await findRecord(EMAIL))!.data).not.toEqual(before))
		session.lock()
		await session.unlockWithPasskey((await session.quickUnlockFor(EMAIL))!)
		expect(api.refresh).toHaveBeenLastCalledWith('refresh-9')
	})
	it('cancelar no autenticador (NotAllowedError): continua bloqueado e o registro fica', async () => {
		const { session, record } = await lockedWithRecord()
		authenticator.get.mockRejectedValueOnce(notAllowed())
		await expect(session.unlockWithPasskey(record)).rejects.toMatchObject({ name: 'NotAllowedError' })
		untouched(session)
		expect(await session.quickUnlockFor(EMAIL)).not.toBeNull()
	})
	it('refresh token recusado (invalid_grant): apaga o registro e pede a senha mestra', async () => {
		const { session, record } = await lockedWithRecord()
		api.refresh.mockRejectedValue(Object.assign(new Error('400'), { response: { status: 400, data: { error: 'invalid_grant' } } }))
		await expect(session.unlockWithPasskey(record)).rejects.toBeInstanceOf(QuickUnlockDisabledError)
		untouched(session)
		await dropped(session)
	})
	it.each([
		['sem rede', new Error('rede')],
		['429', Object.assign(new Error('429'), { response: { status: 429, data: {} } })],
		['400 que não é invalid_grant', Object.assign(new Error('400'), { response: { status: 400, data: { message: 'x' } } })],
	])('%s na renovação: mantém o registro', async (_label, error) => {
		const { session, record } = await lockedWithRecord()
		api.refresh.mockRejectedValue(error)
		await expect(session.unlockWithPasskey(record)).rejects.toBe(error)
		untouched(session)
		expect(await session.quickUnlockFor(EMAIL)).not.toBeNull()
	})
	it('falha no sync: nada publicado', async () => {
		const { session, record } = await lockedWithRecord()
		api.sync.mockRejectedValue(new Error('rede'))
		await expect(session.unlockWithPasskey(record)).rejects.toThrow('rede')
		untouched(session)
	})
	it('perfil de outra conta: recusa', async () => {
		const { session, record } = await lockedWithRecord()
		api.sync.mockResolvedValue({ ...syncData(), profile: { id: 'x', email: 'outra@exemplo.com', key: wrapped } })
		await expect(session.unlockWithPasskey(record)).rejects.toThrow()
		untouched(session)
	})
	it('registro adulterado: o AES-GCM recusa antes de falar com o servidor', async () => {
		const { session, record } = await lockedWithRecord()
		const data = record.data.slice(); data[0] ^= 1
		await putRecord({ ...record, data })
		await expect(session.unlockWithPasskey(record)).rejects.toBeInstanceOf(QuickUnlockDisabledError)
		expect(api.refresh).not.toHaveBeenCalled()
		untouched(session)
		await dropped(session)
	})
	it('falha do crypto.subtle na decifragem: apaga o registro', async () => {
		const { session, record } = await lockedWithRecord()
		vi.spyOn(globalThis.crypto.subtle, 'decrypt').mockRejectedValueOnce(new Error('OperationError'))
		await expect(session.unlockWithPasskey(record)).rejects.toBeInstanceOf(QuickUnlockDisabledError)
		untouched(session)
		await dropped(session)
	})
	it.each([
		['versão desconhecida', { version: 2 }],
		['campo ausente', { iv: undefined }],
	])('formato desconhecido (%s): apaga o registro sem abrir o autenticador', async (_label, change) => {
		const { session, record } = await lockedWithRecord()
		authenticator.get.mockClear()
		await putRecord({ ...record, ...change } as QuickRecord)
		await expect(session.unlockWithPasskey(record)).rejects.toBeInstanceOf(QuickUnlockDisabledError)
		expect(authenticator.get).not.toHaveBeenCalled()
		await dropped(session)
	})
	it('chave do usuário que não abre mais a chave privada da conta: apaga o registro', async () => {
		const { session, record } = await lockedWithRecord()
		const privateKey = encType2(randomBytes(64), randomBytes(64))
		api.sync.mockResolvedValue({ ...syncData(), profile: { id: 'user-1', email: EMAIL, key: wrapped, privateKey } })
		await expect(session.unlockWithPasskey(record)).rejects.toBeInstanceOf(QuickUnlockDisabledError)
		untouched(session)
		await dropped(session)
	})
	it('chave privada que a chave do usuário abre: desbloqueia e mantém o registro', async () => {
		const { session, record } = await lockedWithRecord()
		const privateKey = encType2(randomBytes(64), userKey)
		api.sync.mockResolvedValue({ ...syncData(), profile: { id: 'user-1', email: EMAIL, key: wrapped, privateKey } })
		await session.unlockWithPasskey(record)
		expect(session.unlocked).toBe(true)
		expect(session.quickDisabled).toBe(false)
		expect(await session.quickUnlockInfo()).not.toBeNull()
	})
	it('refresh token recusado no meio da sessão: apaga o registro, avisa e bloqueia', async () => {
		api.token.mockResolvedValue({ Key: wrapped, access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 1 })
		const session = await enabled()
		api.refresh.mockRejectedValue(Object.assign(new Error('400'), { response: { status: 400, data: { error: 'invalid_grant' } } }))
		await expect(session.freshAccessToken()).rejects.toThrow('400')
		untouched(session)
		await dropped(session)
	})
	it('desativado em outra aba: a cópia desta tela não abre o cofre nem o autenticador', async () => {
		const { session, record } = await lockedWithRecord()
		await deleteRecord(record.owner, record.account)
		authenticator.get.mockClear()
		await expect(session.unlockWithPasskey(record)).rejects.toBeInstanceOf(QuickUnlockDisabledError)
		expect(authenticator.get).not.toHaveBeenCalled()
		expect(api.refresh).not.toHaveBeenCalled()
		untouched(session)
	})
	it('desativado enquanto o desbloqueio corre: nada publicado', async () => {
		const { session, record } = await lockedWithRecord()
		api.sync.mockImplementationOnce(async () => { await deleteRecord(record.owner, record.account); return syncData() })
		await expect(session.unlockWithPasskey(record)).rejects.toBeInstanceOf(QuickUnlockDisabledError)
		untouched(session)
		expect(await session.quickUnlockFor(EMAIL)).toBeNull()
	})
	it('desativado e ativado de novo enquanto o desbloqueio corre: a tentativa antiga não vale', async () => {
		const { session, record } = await lockedWithRecord()
		api.sync.mockImplementationOnce(async () => {
			await putRecord({ ...record, credentialId: new Uint8Array(16).fill(9) })
			return syncData()
		})
		await expect(session.unlockWithPasskey(record)).rejects.toThrow()
		untouched(session)
		expect(await session.quickUnlockFor(EMAIL)).not.toBeNull()
	})
	it.each([
		['ilegível', 'nao-e-uma-encstring'],
		['de outro tipo', `0.${Buffer.alloc(16).toString('base64')}|${Buffer.alloc(16).toString('base64')}`],
		['com o MAC truncado', encType2(Buffer.from('chave'), userKey).slice(0, -24)],
	])('chave privada %s não prova nada: desbloqueia e mantém o registro', async (_label, privateKey) => {
		const { session, record } = await lockedWithRecord()
		api.sync.mockResolvedValue({ ...syncData(), profile: { id: 'user-1', email: EMAIL, key: wrapped, privateKey } })
		await session.unlockWithPasskey(record)
		expect(session.unlocked).toBe(true)
		expect(session.quickDisabled).toBe(false)
		expect(await session.quickUnlockInfo()).not.toBeNull()
	})
	it('falha do navegador ao conferir a chave privada (que não é MAC recusado) mantém o registro', async () => {
		const { session, record } = await lockedWithRecord()
		const privateKey = encType2(randomBytes(64), userKey)
		api.sync.mockResolvedValue({ ...syncData(), profile: { id: 'user-1', email: EMAIL, key: wrapped, privateKey } })
		const decrypt = globalThis.crypto.subtle.decrypt.bind(globalThis.crypto.subtle)
		const spy = vi.spyOn(globalThis.crypto.subtle, 'decrypt')
		spy.mockImplementationOnce(decrypt).mockRejectedValueOnce(new Error('OperationError')) // registro, depois a chave privada
		await session.unlockWithPasskey(record)
		expect(session.quickDisabled).toBe(false)
		expect(await session.quickUnlockInfo()).not.toBeNull()
	})
	it('usa o registro gravado agora, não a cópia lida quando a tela abriu', async () => {
		const { session, record } = await lockedWithRecord()
		await session.unlockWithPasskey(record) // "outra aba" renova o token
		session.lock()
		await session.unlockWithPasskey(record)
		expect(api.refresh).toHaveBeenLastCalledWith('refresh-1')
	})
	it('recusa atrasada não apaga um registro regravado nesse meio tempo', async () => {
		const { session, record } = await lockedWithRecord()
		const newer = { ...record, iv: new Uint8Array(12).fill(7) }
		api.refresh.mockImplementationOnce(async () => {
			await putRecord(newer)
			throw Object.assign(new Error('400'), { response: { status: 400, data: { error: 'invalid_grant' } } })
		})
		await expect(session.unlockWithPasskey(record)).rejects.not.toBeInstanceOf(QuickUnlockDisabledError)
		expect(session.quickDisabled).toBe(false)
		expect((await findRecord(EMAIL))?.iv).toEqual(newer.iv)
	})
	it('sem rede no meio da sessão: bloqueia e mantém o registro', async () => {
		api.token.mockResolvedValue({ Key: wrapped, access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 1 })
		const session = await enabled()
		api.refresh.mockRejectedValue(new Error('rede'))
		await expect(session.freshAccessToken()).rejects.toThrow('rede')
		expect(session.quickDisabled).toBe(false)
		expect(await session.quickUnlockFor(EMAIL)).not.toBeNull()
	})
	it.each(['get', 'refresh', 'sync'])('lock() durante %s cancela sem publicar nada', async (step) => {
		const { session, record } = await lockedWithRecord()
		const mock = step === 'get' ? authenticator.get : step === 'refresh' ? api.refresh : api.sync
		const original = mock.getMockImplementation() ?? (async () => ({ access_token: 'access-1', refresh_token: 'refresh-1' }))
		let release!: () => void
		const gate = new Promise<void>((resolve) => { release = resolve })
		mock.mockClear()
		mock.mockImplementationOnce(async (...args: unknown[]) => { await gate; return original(...args as [never]) })
		const pending = session.unlockWithPasskey(record)
		await vi.waitFor(() => expect(mock).toHaveBeenCalled())
		session.lock()
		release()
		await expect(pending).rejects.toBeInstanceOf(LoginCancelledError)
		untouched(session)
		expect(await session.quickUnlockFor(EMAIL)).not.toBeNull()
	})
})

describe('configurações', () => {
	it('informa a data de ativação; a tentativa automática vem desligada', async () => {
		const session = await enabled()
		const info = await session.quickUnlockInfo()
		expect(info?.auto).toBe(false)
		expect(Number.isNaN(Date.parse(info!.createdAt))).toBe(false)
	})
	it('a preferência de tentativa automática sobrevive à renovação do refresh token', async () => {
		const session = await enabled()
		await session.setQuickUnlockAuto(true)
		session.lock()
		const before = (await findRecord(EMAIL))!
		await session.unlockWithPasskey(before)
		const after = (await findRecord(EMAIL))!
		expect(after.data).not.toEqual(before.data)
		expect(after.auto).toBe(true)
		// A sessão aberta guarda o registro antigo: desligar depois não pode ser desfeito por ele.
		await session.setQuickUnlockAuto(false)
		expect((await session.quickUnlockInfo())?.auto).toBe(false)
	})
	it('sem registro (desativado em outra aba) a preferência não é gravada', async () => {
		const session = await enabled()
		expect(await session.setQuickUnlockAuto(true)).toBe(true)
		await session.disableQuickUnlock()
		expect(await session.setQuickUnlockAuto(true)).toBe(false)
		expect(await session.quickUnlockInfo()).toBeNull()
	})
	it('a leitura espera as gravações pendentes, na ordem em que foram pedidas', async () => {
		const session = await enabled()
		const first = session.setQuickUnlockAuto(true)
		const second = session.setQuickUnlockAuto(false)
		expect((await session.quickUnlockInfo())?.auto).toBe(false)
		await Promise.all([first, second])
	})
	it('cofre bloqueado não muda a preferência', async () => {
		await expect(useSession().setQuickUnlockAuto(true)).rejects.toBeInstanceOf(VaultLockedError)
	})
})

describe('desativar e isolamento', () => {
	it('desativar remove o registro; só a senha mestra abre', async () => {
		const session = await enabled()
		await session.disableQuickUnlock()
		expect(await session.quickUnlockInfo()).toBeNull()
		session.lock()
		expect(await session.quickUnlockFor(EMAIL)).toBeNull()
		await session.login(EMAIL, PW)
		expect(session.unlocked).toBe(true)
	})
	it('desativar depois de ativar não é desfeito pela renovação do token', async () => {
		api.token.mockResolvedValue({ Key: wrapped, access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 1 })
		const session = await enabled()
		await session.disableQuickUnlock()
		await session.freshAccessToken()
		await new Promise((resolve) => setTimeout(resolve, 20))
		expect(await session.quickUnlockInfo()).toBeNull()
	})
	it('dois usuários do Nextcloud no mesmo navegador têm registros independentes', async () => {
		const alice = await enabled()
		alice.lock()
		nc.uid = 'bob'
		expect(await alice.quickUnlockFor(EMAIL)).toBeNull()
		const bob = await enabled()
		const bobRecord = (await bob.quickUnlockFor(EMAIL))!
		await bob.disableQuickUnlock()
		bob.lock()
		nc.uid = 'alice'
		const aliceRecord = (await alice.quickUnlockFor(EMAIL))!
		expect(aliceRecord.owner).not.toBe(bobRecord.owner)
		expect(aliceRecord.account).not.toBe(bobRecord.account)
		await alice.unlockWithPasskey(aliceRecord)
		expect(alice.unlocked).toBe(true)
	})
	it('o registro de outro usuário do Nextcloud é recusado', async () => {
		const session = await enabled()
		const record = (await session.quickUnlockFor(EMAIL))!
		session.lock()
		nc.uid = 'bob'
		await expect(session.unlockWithPasskey(record)).rejects.toThrow()
		expect(session.unlocked).toBe(false)
		expect(api.refresh).not.toHaveBeenCalled()
	})
	it('com outro e-mail na tela oferece o único registro; no modo estrito não', async () => {
		const session = await enabled()
		session.lock()
		expect(await session.quickUnlockFor('nuvem@exemplo.com')).not.toBeNull()
		expect(await session.quickUnlockFor('nuvem@exemplo.com', true)).toBeNull()
		expect(await session.quickUnlockFor('  PESSOA@exemplo.com ', true)).not.toBeNull()
	})
	it('sem UID do Nextcloud não há desbloqueio rápido', async () => {
		nc.uid = null
		expect(await useSession().quickUnlockFor(EMAIL)).toBeNull()
		const session = await loggedIn()
		const finish = await session.prepareQuickUnlock(PW)
		await expect(finish!()).rejects.toThrow()
		expect(authenticator.create).not.toHaveBeenCalled()
	})
})
