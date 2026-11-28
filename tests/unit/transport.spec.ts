// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.hoisted(() => vi.fn())
const get = vi.hoisted(() => vi.fn())
const request = vi.hoisted(() => vi.fn())
vi.mock('@nextcloud/axios', () => ({ default: { post, get, request } }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (p: string) => p }))
import { token, refresh, sendEmailCode, createAttachment, uploadAttachment, downloadAttachment, deleteAttachment, TwoFactorInvalidError, TwoFactorRequiredError } from '../../src/api/proxyTransport'

const httpError = (status: number, data: unknown) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } })
// Respostas reais do Vaultwarden 1.37.5 (capturadas no ambiente de dev).
const REQUIRED = { TwoFactorProviders: ['0'], TwoFactorProviders2: { 0: null }, error: 'invalid_grant', error_description: 'Two factor required.' }
const BAD_CODE = { message: 'Invalid TOTP code! Server time: 2026-11-27 23:31:32 UTC IP: 1.2.3.4', errorModel: { message: 'Invalid TOTP code!' } }
// Respostas reais do Vaultwarden 1.37.5 com 2FA por e-mail (provedor 1), capturadas em dev.
const REQUIRED_EMAIL = { MasterPasswordPolicy: { Object: 'masterPasswordPolicy' }, TwoFactorProviders: ['1'], TwoFactorProviders2: { 1: { Email: 'e2*******@exemplo.com' } }, error: 'invalid_grant', error_description: 'Two factor required.' }
const EMAIL_NO_TOKEN = { message: 'No token available! IP: 192.168.65.1', errorModel: { message: 'No token available! IP: 192.168.65.1', object: 'error' } }
const EMAIL_BAD_TOKEN = { message: 'Token is invalid! IP: 192.168.65.1', errorModel: { message: 'Token is invalid! IP: 192.168.65.1', object: 'error' } }
const BAD_PASSWORD = { message: 'Username or password is incorrect. Try again', errorModel: { message: 'Username or password is incorrect. Try again' } }

describe('token()', () => {
	beforeEach(() => { post.mockReset(); globalThis.localStorage?.clear?.() })

	it('servidor pede 2FA → TwoFactorRequiredError com os provedores', async () => {
		post.mockRejectedValue(httpError(400, REQUIRED))
		const err = await token('a@b.c', 'h').catch((e) => e)
		expect(err).toBeInstanceOf(TwoFactorRequiredError); expect(err.providers).toEqual([0])
	})
	it('código errado (400 sem lista de provedores) → TwoFactorInvalidError, sem vazar a mensagem do servidor', async () => {
		post.mockRejectedValue(httpError(400, BAD_CODE))
		const err = await token('a@b.c', 'h', { provider: 0, token: '000000' }).catch((e) => e)
		expect(err).toBeInstanceOf(TwoFactorInvalidError); expect(err.message).not.toMatch(/IP|Server time/)
	})
	it('reconhece também a mensagem do Bitwarden oficial (PascalCase)', async () => {
		post.mockRejectedValue(httpError(400, { ErrorModel: { Message: 'Two-step token is invalid. Try again.' } }))
		expect(await token('a@b.c', 'h', { provider: 0, token: '1' }).catch((e) => e)).toBeInstanceOf(TwoFactorInvalidError)
	})
	it('senha trocada entre os passos (400 que não é de TOTP) NÃO vira "código inválido"', async () => {
		post.mockRejectedValue(httpError(400, BAD_PASSWORD))
		const err = await token('a@b.c', 'h', { provider: 0, token: '123456' }).catch((e) => e)
		expect(err).not.toBeInstanceOf(TwoFactorInvalidError); expect(err.response.status).toBe(400)
	})
	it('senha errada sem 2FA continua um erro HTTP 400 comum', async () => {
		post.mockRejectedValue(httpError(400, BAD_PASSWORD))
		const err = await token('a@b.c', 'h').catch((e) => e)
		expect(err).not.toBeInstanceOf(TwoFactorRequiredError); expect(err.response.status).toBe(400)
	})
	it('429 e erros de rede passam como estão', async () => {
		post.mockRejectedValue(httpError(429, {}))
		expect((await token('a@b.c', 'h', { provider: 0, token: '1' }).catch((e) => e)).response.status).toBe(429)
		post.mockRejectedValue(new Error('rede'))
		expect((await token('a@b.c', 'h').catch((e) => e)).message).toBe('rede')
	})
	it('envia os campos de 2FA no corpo, sem lembrar o dispositivo', async () => {
		post.mockResolvedValue({ data: { access_token: 'x' } })
		await token('a@b.c', 'h', { provider: 0, token: '123456' })
		const form = new URLSearchParams(post.mock.calls[0][1])
		expect(form.get('twoFactorToken')).toBe('123456'); expect(form.get('twoFactorProvider')).toBe('0'); expect(form.get('twoFactorRemember')).toBe('0')
		expect(form.get('grant_type')).toBe('password')
	})
	describe('2FA por e-mail e dispositivo lembrado', () => {
		it('servidor pede o e-mail: TwoFactorRequiredError traz o provedor 1 e o e-mail mascarado', async () => {
			post.mockRejectedValue(httpError(400, REQUIRED_EMAIL))
			const err = await token('a@b.c', 'h').catch((e) => e)
			expect(err).toBeInstanceOf(TwoFactorRequiredError)
			expect(err.providers).toEqual([1]); expect(err.emailHint).toBe('e2*******@exemplo.com')
		})
		it('app autenticador sem e-mail: sem dica de e-mail', async () => {
			post.mockRejectedValue(httpError(400, REQUIRED))
			expect((await token('a@b.c', 'h').catch((e) => e)).emailHint).toBe('')
		})
		it.each([['sem pedir o código antes', EMAIL_NO_TOKEN], ['código errado', EMAIL_BAD_TOKEN]])('e-mail, %s → TwoFactorInvalidError, sem vazar o IP do servidor', async (_n, body) => {
			post.mockRejectedValue(httpError(400, body))
			const err = await token('a@b.c', 'h', { provider: 1, token: '000000' }).catch((e) => e)
			expect(err).toBeInstanceOf(TwoFactorInvalidError); expect(err.message).not.toMatch(/IP|192/)
		})
		it('envia o provedor 1 e só pede o token de lembrança quando marcado', async () => {
			post.mockResolvedValue({ data: { access_token: 'x' } })
			await token('a@b.c', 'h', { provider: 1, token: '123456', remember: true })
			await token('a@b.c', 'h', { provider: 1, token: '123456' })
			const [on, off] = post.mock.calls.map((c) => new URLSearchParams(c[1]))
			expect(on.get('twoFactorProvider')).toBe('1'); expect(on.get('twoFactorRemember')).toBe('1')
			expect(off.get('twoFactorRemember')).toBe('0')
		})
		it('dispositivo lembrado (provedor 5): nunca pede outro token de lembrança', async () => {
			post.mockResolvedValue({ data: { access_token: 'x' } })
			await token('a@b.c', 'h', { provider: 5, token: 'LEMBRADO', remember: true })
			const form = new URLSearchParams(post.mock.calls[0][1])
			expect(form.get('twoFactorProvider')).toBe('5'); expect(form.get('twoFactorToken')).toBe('LEMBRADO'); expect(form.get('twoFactorRemember')).toBe('0')
		})
		it('token lembrado recusado (volta a lista de provedores) → TwoFactorRequiredError, não "código inválido"', async () => {
			post.mockRejectedValue(httpError(400, REQUIRED_EMAIL))
			const err = await token('a@b.c', 'h', { provider: 5, token: 'VELHO' }).catch((e) => e)
			expect(err).toBeInstanceOf(TwoFactorRequiredError); expect(err.providers).toEqual([1])
		})
		it('sendEmailCode: POST público com e-mail e hash, sem token de autorização', async () => {
			post.mockResolvedValue({ data: '' })
			await sendEmailCode('a@b.c', 'hash')
			expect(post.mock.calls[0][0]).toBe('/apps/cloudwarden/proxy/api/two-factor/send-email-login')
			expect(post.mock.calls[0][1]).toEqual({ email: 'a@b.c', masterPasswordHash: 'hash' })
			expect(JSON.stringify(post.mock.calls[0][2])).not.toMatch(/Authorization/i)
		})
	})
	it('refresh usa grant_type=refresh_token', async () => {
		post.mockResolvedValue({ data: { access_token: 'n' } })
		await refresh('r1')
		const form = new URLSearchParams(post.mock.calls[0][1])
		expect(form.get('grant_type')).toBe('refresh_token'); expect(form.get('refresh_token')).toBe('r1')
	})
})

describe('anexos', () => {
	const C = '5bb6c81e-e311-4e14-b508-d81f3f9701b7'; const A = '4e2987a8fd83cc865d52'
	beforeEach(() => { post.mockReset(); get.mockReset(); request.mockReset() })

	it('createAttachment envia só metadados cifrados e devolve o id', async () => {
		request.mockResolvedValue({ data: { attachmentId: A, url: 'x', cipherResponse: {} } })
		expect(await createAttachment('tok', C, { key: '2.k', fileName: '2.n', fileSize: 10, adminRequest: false })).toEqual({ attachmentId: A })
		expect(request.mock.calls[0][0]).toMatchObject({ method: 'POST', url: `/apps/cloudwarden/proxy/api/ciphers/${C}/attachment/v2`, data: { fileSize: 10 } })
		expect(request.mock.calls[0][0].headers['X-Cloudwarden-Authorization']).toBe('Bearer tok')
	})
	it('createAttachment sem id na resposta é erro', async () => {
		request.mockResolvedValue({ data: {} })
		await expect(createAttachment('tok', C, {})).rejects.toThrow(/id de anexo/)
	})
	it('uploadAttachment manda o arquivo cifrado como corpo bruto (octet-stream), sem reinterpretar', async () => {
		post.mockResolvedValue({ data: '' })
		const bytes = new Uint8Array([2, 1, 2, 3])
		await uploadAttachment('tok', C, A, bytes)
		const [url, body, cfg] = post.mock.calls[0]
		expect(url).toBe(`/apps/cloudwarden/proxy/api/ciphers/${C}/attachment/${A}`)
		expect(body).toBe(bytes)
		expect(cfg.headers['Content-Type']).toBe('application/octet-stream')
		expect(cfg.transformRequest[0](bytes)).toBe(bytes) // sem serializar para JSON
		expect(cfg.headers['X-Cloudwarden-Authorization']).toBe('Bearer tok')
	})
	it('downloadAttachment usa só o token da URL e busca o arquivo pelo proxy, como binário', async () => {
		get.mockResolvedValueOnce({ data: { id: A, url: `http://vault.interno:8222/attachments/${C}/${A}?token=a.b.c` } })
			.mockResolvedValueOnce({ data: new Uint8Array([9, 8, 7]).buffer })
		const out = await downloadAttachment('tok', C, A)
		expect(Array.from(out)).toEqual([9, 8, 7])
		expect(get.mock.calls[0][0]).toBe(`/apps/cloudwarden/proxy/api/ciphers/${C}/attachment/${A}`)
		expect(get.mock.calls[1][0]).toBe(`/apps/cloudwarden/proxy/attachments/${C}/${A}`)
		expect(get.mock.calls[1][1]).toMatchObject({ params: { token: 'a.b.c' }, responseType: 'arraybuffer' })
		expect(JSON.stringify(get.mock.calls)).not.toContain('vault.interno') // o navegador nunca fala com o endereço do Vaultwarden
	})
	it('downloadAttachment sem token na resposta é erro e não busca o arquivo', async () => {
		get.mockResolvedValueOnce({ data: { id: A, url: `http://v/attachments/${C}/${A}` } })
		await expect(downloadAttachment('tok', C, A)).rejects.toThrow(/token/)
		expect(get).toHaveBeenCalledTimes(1)
	})
	it('deleteAttachment usa DELETE na rota do anexo', async () => {
		request.mockResolvedValue({ data: '' })
		await deleteAttachment('tok', C, A)
		expect(request.mock.calls[0][0]).toMatchObject({ method: 'DELETE', url: `/apps/cloudwarden/proxy/api/ciphers/${C}/attachment/${A}` })
	})
})

