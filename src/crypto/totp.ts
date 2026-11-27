// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as OTPAuth from 'otpauth'

export type TotpParse = { ok: true; totp: OTPAuth.TOTP } | { ok: false; reason: string }
export interface TotpState { code: string; period: number; remaining: number }

/** Aceita segredo base32 puro ou URI otpauth://. Steam (steam://) fica fora do MVP. */
export function parseTotp(value: string): TotpParse {
	const v = value.trim()
	if (!v) return { ok: false, reason: 'vazio' }
	if (v.toLowerCase().startsWith('steam://')) return { ok: false, reason: 'Códigos Steam ainda não são suportados' }
	try {
		if (v.toLowerCase().startsWith('otpauth://')) {
			const parsed = OTPAuth.URI.parse(v)
			if (!(parsed instanceof OTPAuth.TOTP)) return { ok: false, reason: 'Apenas TOTP é suportado' }
			return { ok: true, totp: parsed }
		}
		const secret = OTPAuth.Secret.fromBase32(v.replace(/\s+/g, '').toUpperCase())
		return { ok: true, totp: new OTPAuth.TOTP({ secret, algorithm: 'SHA1', digits: 6, period: 30 }) }
	} catch {
		return { ok: false, reason: 'Segredo TOTP inválido' }
	}
}

export function totpState(totp: OTPAuth.TOTP, nowMs: number): TotpState {
	const period = totp.period
	return { code: totp.generate({ timestamp: nowMs }), period, remaining: period - (Math.floor(nowMs / 1000) % period) }
}
