// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { authEmailHeader, pick } from '../../src/api/endpoints'

describe('endpoints', () => {
	it('Auth-Email é base64url sem padding', () => {
		expect(authEmailHeader('a@b.c')).toBe('YUBiLmM')
		expect(authEmailHeader('???>>>')).not.toMatch(/[+/=]/)
	})
	it('pick ignora a caixa da chave', () => {
		expect(pick({ PrivateKey: 'x' }, 'privateKey')).toBe('x')
		expect(pick({ a: 1 }, 'b')).toBeUndefined()
	})
})
