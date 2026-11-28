// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.hoisted(() => vi.fn())
vi.mock('@nextcloud/axios', () => ({ default: { post, get: vi.fn() } }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (p: string) => p }))
import { token, refresh, TwoFactorInvalidError, TwoFactorRequiredError } from '../../src/api/proxyTransport'

const httpError = (status: number, data: unknown) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } })
// Respostas reais do Vaultwarden 1.37.5 (capturadas no ambiente de dev).
const REQUIRED = { TwoFactorProviders: ['0'], TwoFactorProviders2: { 0: null }, error: 'invalid_grant', error_description: 'Two factor required.' }
const BAD_CODE = { message: 'Invalid TOTP code! Server time: 2026-11-27 23:31:32 UTC IP: 1.2.3.4', errorModel: { message: 'Invalid TOTP code!' } }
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
	it('refresh usa grant_type=refresh_token', async () => {
		post.mockResolvedValue({ data: { access_token: 'n' } })
		await refresh('r1')
		const form = new URLSearchParams(post.mock.calls[0][1])
		expect(form.get('grant_type')).toBe('refresh_token'); expect(form.get('refresh_token')).toBe('r1')
	})
})
