// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { parseTotp, totpState } from '../../src/crypto/totp'

// RFC 6238: segredo ASCII "12345678901234567890" em base32, SHA-1.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

describe('totp', () => {
	it('bate com o vetor oficial da RFC 6238 (t=59 → 287082)', () => {
		const p = parseTotp(RFC_SECRET)
		if (!p.ok) throw new Error(p.reason)
		expect(totpState(p.totp, 59_000).code).toBe('287082')
		expect(totpState(p.totp, 1111111109_000).code).toBe('081804')
	})
	it('contagem regressiva do período', () => {
		const p = parseTotp(RFC_SECRET)
		if (!p.ok) throw new Error(p.reason)
		expect(totpState(p.totp, 59_000).remaining).toBe(1)
		expect(totpState(p.totp, 60_000).remaining).toBe(30)
	})
	it('aceita espaços, minúsculas e URI otpauth', () => {
		expect(parseTotp('gezd gnbv gy3t qojq gezd gnbv gy3t qojq').ok).toBe(true)
		const u = parseTotp(`otpauth://totp/Teste:a@b.c?secret=${RFC_SECRET}&digits=8&period=30&issuer=Teste`)
		if (!u.ok) throw new Error(u.reason)
		expect(totpState(u.totp, 59_000).code).toBe('94287082')
	})
	it('aceita hífens no base32', () => {
		expect(parseTotp('JBSW-Y3DP-EHPK-3PXP').ok).toBe(true)
	})
	it('Steam, HOTP, lixo e vazio não geram código', () => {
		expect(parseTotp('steam://ABC')).toEqual({ ok: false, reason: 'steam' })
		expect(parseTotp('otpauth://hotp/x?secret=' + RFC_SECRET + '&counter=1')).toEqual({ ok: false, reason: 'hotp' })
		expect(parseTotp('###').ok).toBe(false)
		expect(parseTotp('A').ok).toBe(false)
		expect(parseTotp('====').ok).toBe(false)
		expect(parseTotp('otpauth://totp/x?secret=AAAA').ok).toBe(false)
		expect(parseTotp('').ok).toBe(false)
	})
})
