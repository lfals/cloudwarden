// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as OTPAuth from 'otpauth'

export type TotpError = 'empty' | 'steam' | 'hotp' | 'invalid'
export type TotpParse = { ok: true; totp: OTPAuth.TOTP } | { ok: false; reason: TotpError }

/** Mínimo de 80 bits (16 caracteres base32), o menor segredo usado na prática. Rejeita "A" e "====". */
const MIN_SECRET_BYTES = 10
export interface TotpState { code: string; period: number; remaining: number }

/** Aceita segredo base32 puro ou URI otpauth://. Steam (steam://) fica fora do MVP. */
export function parseTotp(value: string): TotpParse {
	const v = value.trim()
	if (!v) return { ok: false, reason: 'empty' }
	if (v.toLowerCase().startsWith('steam://')) return { ok: false, reason: 'steam' }
	try {
		if (v.toLowerCase().startsWith('otpauth://')) {
			const parsed = OTPAuth.URI.parse(v)
			if (!(parsed instanceof OTPAuth.TOTP)) return { ok: false, reason: 'hotp' }
			if (parsed.secret.bytes.length < MIN_SECRET_BYTES) return { ok: false, reason: 'invalid' }
			return { ok: true, totp: parsed }
		}
		const secret = OTPAuth.Secret.fromBase32(v.replace(/[\s-]+/g, '').toUpperCase())
		if (secret.bytes.length < MIN_SECRET_BYTES) return { ok: false, reason: 'invalid' }
		return { ok: true, totp: new OTPAuth.TOTP({ secret, algorithm: 'SHA1', digits: 6, period: 30 }) }
	} catch {
		return { ok: false, reason: 'invalid' }
	}
}

export function totpState(totp: OTPAuth.TOTP, nowMs: number): TotpState {
	const period = totp.period
	return { code: totp.generate({ timestamp: nowMs }), period, remaining: period - (Math.floor(nowMs / 1000) % period) }
}
