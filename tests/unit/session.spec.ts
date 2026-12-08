// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null })) // a session.ts o usa no desbloqueio rápido; fora do navegador ele não carrega
const api = vi.hoisted(() => ({ prelogin: vi.fn(), token: vi.fn(), sync: vi.fn(), refresh: vi.fn(), sendEmailCode: vi.fn() }))
vi.mock('../../src/api/proxyTransport', () => api)
import { LoginCancelledError, TwoFactorInvalidError, TwoFactorRequiredError } from '../../src/api/errors'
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
	it('SSO unlocks the verified account locally without sending the master password hash to the token endpoint', async () => {
		api.prelogin.mockClear()
		api.token.mockClear()
		api.sync.mockResolvedValue({ profile: { email: EMAIL, id: 'fixture-id' }, ciphers: [], folders: [] })
		const session = useSession()
		await session.unlockSso(EMAIL, PW, { Key: encType2(userKey, stretched), access_token: 'tok', Kdf: 0, KdfIterations: 100_000 })
		expect(session.unlocked).toBe(true)
		expect(api.prelogin).not.toHaveBeenCalled()
		expect(api.token).not.toHaveBeenCalled()
		expect(await session.verifyPassword(PW)).toBe(true)
		session.lock()
		expect(session.hasKey()).toBe(false)
	})

	it('SSO rejects an unexpected authenticated profile before publishing decrypted data', async () => {
		api.sync.mockResolvedValue({ profile: { email: 'other@example.test' }, ciphers: [], folders: [] })
		const session = useSession()
		await expect(session.unlockSso(EMAIL, PW, { Key: encType2(userKey, stretched), access_token: 'tok', Kdf: 0, KdfIterations: 100_000 })).rejects.toThrow()
		expect(session.unlocked).toBe(false)
		expect(session.hasKey()).toBe(false)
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

	describe('2FA (app autenticador)', () => {
		it('pede o código quando o servidor exige o segundo fator', async () => {
			api.token.mockRejectedValue(new TwoFactorRequiredError([0, 1]))
			const s = useSession()
			await expect(s.login(EMAIL, PW)).rejects.toBeInstanceOf(TwoFactorRequiredError)
			expect(s.hasKey()).toBe(false); expect(s.unlocked).toBe(false)
		})
		it('com o código, reenvia o token com provider 0 e desbloqueia', async () => {
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			const s = useSession(); await s.login(EMAIL, PW, ' 123456 ')
			expect(api.token).toHaveBeenCalledWith(EMAIL, expect.any(String), { provider: 0, token: '123456' })
			expect(s.unlocked).toBe(true)
		})
		it('código recusado: erro e nada retido', async () => {
			api.token.mockRejectedValue(new TwoFactorInvalidError())
			const s = useSession()
			await expect(s.login(EMAIL, PW, '000000')).rejects.toBeInstanceOf(TwoFactorInvalidError)
			expect(s.hasKey()).toBe(false)
		})
		it('conta só com provedor não suportado (ex.: Yubikey, 3) dá erro claro e não envia e-mail', async () => {
			api.token.mockRejectedValue(new TwoFactorRequiredError([3]))
			const s = useSession()
			await expect(s.login(EMAIL, PW)).rejects.toThrow(/second factor.*not supported/i)
			expect(api.sendEmailCode).not.toHaveBeenCalled()
		})
	})

	describe('2FA por e-mail e dispositivo lembrado', () => {
		const store = new Map<string, string>()
		beforeEach(() => {
			store.clear()
			api.sendEmailCode.mockReset().mockResolvedValue(undefined)
			vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } })
		})
		afterEach(() => vi.unstubAllGlobals())

		it('e-mail é o único método: o app pede o envio do código e avisa quem chamou', async () => {
			api.token.mockRejectedValue(new TwoFactorRequiredError([1], 'a*@b.c'))
			const s = useSession()
			const err = await s.login(EMAIL, PW).catch((e) => e)
			expect(err).toBeInstanceOf(TwoFactorRequiredError)
			expect(err.emailSent).toBe(true); expect(err.emailHint).toBe('a*@b.c')
			expect(api.sendEmailCode).toHaveBeenCalledOnce()
			expect(api.sendEmailCode).toHaveBeenCalledWith(EMAIL, expect.any(String))
			expect(s.hasKey()).toBe(false)
		})
		it('com app autenticador E e-mail: não envia e-mail sozinho; só quando o usuário escolhe o e-mail', async () => {
			api.token.mockRejectedValue(new TwoFactorRequiredError([0, 1], 'a*@b.c'))
			const s = useSession()
			const first = await s.login(EMAIL, PW).catch((e) => e)
			expect(first.emailSent).toBe(false); expect(api.sendEmailCode).not.toHaveBeenCalled()
			const chosen = await s.login(EMAIL, PW, { provider: 1, code: '' }).catch((e) => e)
			expect(chosen.emailSent).toBe(true); expect(api.sendEmailCode).toHaveBeenCalledOnce()
		})
		it('com o código do e-mail, envia provider 1 e desbloqueia', async () => {
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			const s = useSession(); await s.login(EMAIL, PW, { provider: 1, code: ' 654321 ' })
			expect(api.token).toHaveBeenCalledWith(EMAIL, expect.any(String), { provider: 1, token: '654321', remember: undefined })
			expect(api.sendEmailCode).not.toHaveBeenCalled(); expect(s.unlocked).toBe(true)
		})
		it('lembrar dispositivo: guarda o token devolvido e o usa no login seguinte, sem pedir código', async () => {
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), PrivateKey: null, access_token: 'tok', TwoFactorToken: 'LEMBRADO' })
			const s = useSession(); await s.login(EMAIL, PW, { provider: 1, code: '123456', remember: true })
			expect(api.token).toHaveBeenLastCalledWith(EMAIL, expect.any(String), { provider: 1, token: '123456', remember: true })
			expect(store.get('cloudwarden.2faRemember.a@b.c')).toBe('LEMBRADO')
			s.lock()
			await s.login(EMAIL, PW)
			expect(api.token).toHaveBeenLastCalledWith(EMAIL, expect.any(String), { provider: 5, token: 'LEMBRADO' })
			expect(s.unlocked).toBe(true)
		})
		it('sem marcar a opção, o token devolvido pelo servidor NÃO é guardado', async () => {
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), PrivateKey: null, access_token: 'tok', TwoFactorToken: 'LEMBRADO' })
			const s = useSession(); await s.login(EMAIL, PW, { provider: 1, code: '123456', remember: false })
			expect(store.size).toBe(0)
		})
		it('token lembrado recusado: é apagado e o código volta a ser pedido (e o e-mail enviado)', async () => {
			store.set('cloudwarden.2faRemember.a@b.c', 'VELHO')
			api.token.mockRejectedValue(new TwoFactorRequiredError([1], 'a*@b.c'))
			const s = useSession()
			const err = await s.login(EMAIL, PW).catch((e) => e)
			expect(api.token).toHaveBeenCalledWith(EMAIL, expect.any(String), { provider: 5, token: 'VELHO' })
			expect(store.has('cloudwarden.2faRemember.a@b.c')).toBe(false)
			expect(err).toBeInstanceOf(TwoFactorRequiredError); expect(err.emailSent).toBe(true)
		})
		it('com código informado, o token lembrado nem é tentado', async () => {
			store.set('cloudwarden.2faRemember.a@b.c', 'LEMBRADO')
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			const s = useSession(); await s.login(EMAIL, PW, '123456')
			expect(api.token).toHaveBeenCalledWith(EMAIL, expect.any(String), { provider: 0, token: '123456', remember: undefined })
		})
		it('falha ao enviar o e-mail: erro e nada retido', async () => {
			api.token.mockRejectedValue(new TwoFactorRequiredError([1]))
			api.sendEmailCode.mockRejectedValue(new Error('smtp fora'))
			const s = useSession()
			await expect(s.login(EMAIL, PW)).rejects.toThrow('smtp fora')
			expect(s.hasKey()).toBe(false)
		})
	})

	describe('cancelamento real do login (Argon2id e etapas)', () => {
		class FakeWorker {
			static last: FakeWorker
			onmessage: ((ev: { data: unknown }) => void) | null = null
			onerror: ((e: { message: string }) => void) | null = null
			onmessageerror: (() => void) | null = null
			terminated = false
			constructor() { FakeWorker.last = this }
			postMessage(msg: unknown, transfer: Transferable[]) { structuredClone(msg, { transfer }) }
			terminate() { this.terminated = true }
		}
		beforeEach(() => {
			vi.stubGlobal('Worker', FakeWorker)
			api.prelogin.mockResolvedValue({ kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 4 })
		})
		afterEach(() => { vi.unstubAllGlobals() })

		it('lock() no meio da derivação do Argon2id encerra o worker e cancela sem chamar o servidor', async () => {
			const s = useSession()
			const p = s.login(EMAIL, PW)
			const rejected = expect(p).rejects.toBeInstanceOf(LoginCancelledError)
			await vi.waitFor(() => expect(FakeWorker.last).toBeDefined())
			s.lock()
			await rejected
			expect(FakeWorker.last.terminated).toBe(true)
			expect(api.token).not.toHaveBeenCalled(); expect(api.sync).not.toHaveBeenCalled()
			expect(s.hasKey()).toBe(false)
		})
		it('prelogin que REJEITA depois do cancelamento vira LoginCancelledError (não o erro bruto)', async () => {
			let fail!: (e: Error) => void
			api.prelogin.mockImplementation(() => new Promise((_r, rej) => { fail = rej }))
			const s = useSession()
			const p = s.login(EMAIL, PW)
			const rejected = expect(p).rejects.toBeInstanceOf(LoginCancelledError)
			await vi.waitFor(() => expect(api.prelogin).toHaveBeenCalled())
			s.lock()
			fail(new Error('rede caiu'))
			await rejected
			expect(api.token).not.toHaveBeenCalled(); expect(s.hasKey()).toBe(false)
		})
		it('prelogin que falha SEM cancelamento continua sendo o erro real (e não deixa abort pendente)', async () => {
			api.prelogin.mockRejectedValue(new Error('rede caiu'))
			const s = useSession()
			await expect(s.login(EMAIL, PW)).rejects.toThrow('rede caiu')
			api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			await s.login(EMAIL, PW) // um login seguinte funciona normalmente
			expect(s.unlocked).toBe(true)
		})
		it('cancelado durante a derivação (PBKDF2): não envia o token ao servidor', async () => {
			api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
			const s = useSession()
			const p = s.login(EMAIL, PW, '123456')
			const rejected = expect(p).rejects.toBeInstanceOf(LoginCancelledError)
			await vi.waitFor(() => expect(api.prelogin).toHaveBeenCalled())
			s.lock() // cai durante masterKey/hash
			await rejected
			expect(api.token).not.toHaveBeenCalled()
		})
		it('cancelado depois do token: não chama o sync', async () => {
			api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
			let release!: (v: unknown) => void
			api.token.mockImplementation(() => new Promise((r) => { release = r }))
			const s = useSession()
			const p = s.login(EMAIL, PW)
			const rejected = expect(p).rejects.toBeInstanceOf(LoginCancelledError)
			await vi.waitFor(() => expect(api.token).toHaveBeenCalled())
			s.lock()
			release({ Key: encType2(userKey, stretched), access_token: 'a', refresh_token: 'r', expires_in: 3600 })
			await rejected
			expect(api.sync).not.toHaveBeenCalled(); expect(s.hasKey()).toBe(false)
		})
		it('um login novo substitui o anterior e não é derrubado pelo cancelamento dele', async () => {
			api.prelogin.mockResolvedValue({ kdf: 0, kdfIterations: 100_000 })
			let releaseFirst!: (v: unknown) => void
			api.token.mockImplementationOnce(() => new Promise((r) => { releaseFirst = r }))
			const s = useSession()
			const first = s.login(EMAIL, PW)
			const firstRejected = expect(first).rejects.toBeInstanceOf(LoginCancelledError)
			await vi.waitFor(() => expect(api.token).toHaveBeenCalledTimes(1))
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), access_token: 'novo', refresh_token: 'r', expires_in: 3600 })
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			await s.login(EMAIL, PW) // segundo login substitui o primeiro
			releaseFirst({ Key: encType2(userKey, stretched), access_token: 'velho', refresh_token: 'r', expires_in: 3600 })
			await firstRejected
			expect(s.unlocked).toBe(true); expect(s.hasKey()).toBe(true) // a sessão nova sobrevive
			expect(await s.freshAccessToken()).toBe('novo')
		})
	})

	describe('cancelamento do login em andamento', () => {
		it('lock() durante o login (abandono/bloqueio) impede a publicação de chave e tokens', async () => {
			let release!: (v: unknown) => void
			api.sync.mockImplementation(() => new Promise((r) => { release = r }))
			const s = useSession()
			const p = s.login(EMAIL, PW)
			const rejected = expect(p).rejects.toBeInstanceOf(LoginCancelledError)
			await vi.waitFor(() => expect(api.sync).toHaveBeenCalled())
			s.lock() // cancela
			release({ ciphers: [], folders: [] })
			await rejected
			expect(s.unlocked).toBe(false); expect(s.hasKey()).toBe(false); expect(useVault().items).toHaveLength(0)
		})
		it('um login antigo que falha tarde não derruba a sessão mais nova', async () => {
			let fail!: (e: Error) => void
			api.sync.mockImplementationOnce(() => new Promise((_r, rej) => { fail = rej }))
			const s = useSession()
			const old = s.login(EMAIL, PW).catch((e) => e)
			await vi.waitFor(() => expect(api.sync).toHaveBeenCalled())
			s.lock() // cancela o antigo
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			await s.login(EMAIL, PW) // sessão nova
			fail(new Error('rede tardia')); await old
			expect(s.unlocked).toBe(true); expect(s.hasKey()).toBe(true)
		})
	})

	describe('expires_in', () => {
		beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-01-01T00:00:00Z')) })
		afterEach(() => { vi.useRealTimers() })
		it.each([[true], ['3600'], [NaN], [-5], [0], [null]])('valor %s cai no padrão de 1 h (não vira 1 segundo)', async (bad) => {
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), access_token: 'a1', refresh_token: 'r1', expires_in: bad })
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			const s = useSession(); await s.login(EMAIL, PW)
			vi.setSystemTime(Date.now() + 30 * 60_000) // 30 min depois: ainda válido, sem renovar
			expect(await s.freshAccessToken()).toBe('a1'); expect(api.refresh).not.toHaveBeenCalled()
		})
	})

	describe('refresh token', () => {
		beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-01-01T00:00:00Z')) })
		afterEach(() => { vi.useRealTimers() })

		it('não renova enquanto o token é válido', async () => {
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), access_token: 'a1', refresh_token: 'r1', expires_in: 7200 })
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			const s = useSession(); await s.login(EMAIL, PW)
			expect(await s.freshAccessToken()).toBe('a1'); expect(api.refresh).not.toHaveBeenCalled()
		})
		it('renova perto de expirar e guarda o novo refresh token', async () => {
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), access_token: 'a1', refresh_token: 'r1', expires_in: 3600 })
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			api.refresh.mockResolvedValue({ access_token: 'a2', refresh_token: 'r2', expires_in: 3600 })
			const s = useSession(); await s.login(EMAIL, PW)
			vi.setSystemTime(Date.now() + 3600_000 - 30_000)
			expect(await s.freshAccessToken()).toBe('a2'); expect(api.refresh).toHaveBeenCalledWith('r1')
			vi.setSystemTime(Date.now() + 3600_000 - 30_000)
			await s.freshAccessToken(); expect(api.refresh).toHaveBeenLastCalledWith('r2')
		})
		it('falha ao renovar bloqueia o cofre', async () => {
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), access_token: 'a1', refresh_token: 'r1', expires_in: 3600 })
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			api.refresh.mockRejectedValue(new Error('401'))
			const s = useSession(); await s.login(EMAIL, PW)
			vi.setSystemTime(Date.now() + 3600_000)
			await expect(s.freshAccessToken()).rejects.toThrow('401')
			expect(s.unlocked).toBe(false); expect(s.hasKey()).toBe(false)
		})
		const logged = async (extra = {}) => {
			api.token.mockResolvedValue({ Key: encType2(userKey, stretched), access_token: 'a1', refresh_token: 'r1', expires_in: 3600, ...extra })
			api.sync.mockResolvedValue({ ciphers: [], folders: [] })
			const s = useSession(); await s.login(EMAIL, PW)
			vi.setSystemTime(Date.now() + 3600_000 - 30_000) // dentro da janela de renovação
			return s
		}
		it('chamadas simultâneas compartilham UMA renovação', async () => {
			const s = await logged()
			api.refresh.mockImplementation(async () => { await Promise.resolve(); return { access_token: 'a2', refresh_token: 'r2', expires_in: 3600 } })
			const [x, y, z] = await Promise.all([s.freshAccessToken(), s.freshAccessToken(), s.freshAccessToken()])
			expect([x, y, z]).toEqual(['a2', 'a2', 'a2']); expect(api.refresh).toHaveBeenCalledTimes(1)
		})
		it('bloquear durante a renovação não ressuscita os tokens', async () => {
			const s = await logged()
			let release!: (v: unknown) => void
			api.refresh.mockImplementation(() => new Promise((r) => { release = r }))
			const p = s.freshAccessToken(); const rejected = expect(p).rejects.toThrow(/locked/i)
			s.lock()
			release({ access_token: 'a2', refresh_token: 'r2', expires_in: 3600 })
			await rejected
			expect(s.hasKey()).toBe(false); await expect(s.freshAccessToken()).rejects.toThrow(/locked/i)
		})
		it('renovação tardia que falha não bloqueia uma sessão NOVA', async () => {
			const s = await logged()
			let fail!: (e: Error) => void
			api.refresh.mockImplementation(() => new Promise((_r, rej) => { fail = rej }))
			const p = s.freshAccessToken().catch((e) => e)
			s.lock()
			await s.login(EMAIL, PW) // nova sessão
			fail(new Error('401 tardio')); await p
			expect(s.unlocked).toBe(true); expect(s.hasKey()).toBe(true)
		})
		it('resposta sem access_token bloqueia; expires_in inválido cai no padrão', async () => {
			const s = await logged()
			api.refresh.mockResolvedValue({ refresh_token: 'r2', expires_in: 3600 })
			await expect(s.freshAccessToken()).rejects.toThrow(/without an access token/); expect(s.unlocked).toBe(false)
			const s2 = await logged()
			api.refresh.mockResolvedValue({ access_token: 'a9', refresh_token: 'r9', expires_in: 'x' })
			expect(await s2.freshAccessToken()).toBe('a9')
			vi.setSystemTime(Date.now() + 3600_000 - 30_000) // o padrão de 1 h foi aplicado: renova de novo perto de 1 h
			api.refresh.mockResolvedValue({ access_token: 'a10', refresh_token: 'r10', expires_in: 3600 })
			expect(await s2.freshAccessToken()).toBe('a10')
		})
		it('bloqueado: não entrega token', async () => {
			await expect(useSession().freshAccessToken()).rejects.toThrow(/locked/i)
		})
	})
})
