// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from '@nextcloud/l10n'

export const EncType = { AesCbc256_B64: 0, AesCbc256_HmacSha256_B64: 2, Rsa2048_OaepSha256_B64: 3, Rsa2048_OaepSha1_B64: 4, Cose_Encrypt0_B64: 7 } as const

export class UnsupportedEncStringError extends Error {}

export interface EncString {
	type: number
	iv: Uint8Array
	data: Uint8Array
	mac?: Uint8Array
}

const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
/** Base64 em blocos: `String.fromCharCode(...b)` estoura a pilha com ~100 KB (notas grandes). */
export function toB64(b: Uint8Array): string {
	let bin = ''
	for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000))
	return btoa(bin)
}

/** Faz o parse de "2.iv|ct|mac" (tipos 0 e 2). Outros tipos geram erro claro. */
export function parseEncString(s: string): EncString {
	const dot = s.indexOf('.')
	if (dot < 1) throw new UnsupportedEncStringError(t('cloudwarden', 'Invalid EncString'))
	const type = Number(s.slice(0, dot))
	const parts = s.slice(dot + 1).split('|')
	if (type === EncType.Cose_Encrypt0_B64) {
		throw new UnsupportedEncStringError(t('cloudwarden', 'Account with V2 encryption (COSE, type 7) is not supported yet'))
	}
	if (type === EncType.AesCbc256_B64 && parts.length === 2) {
		return { type, iv: b64(parts[0]), data: b64(parts[1]) }
	}
	if (type === EncType.AesCbc256_HmacSha256_B64 && parts.length === 3) {
		return { type, iv: b64(parts[0]), data: b64(parts[1]), mac: b64(parts[2]) }
	}
	throw new UnsupportedEncStringError(t('cloudwarden', 'EncString type {type} is not supported yet', { type }))
}

/** EncString RSA-OAEP ("3.base64" com SHA-256 ou "4.base64" com SHA-1): só o texto cifrado, sem IV nem MAC. */
export function parseRsaEncString(s: string): { type: 3 | 4; data: Uint8Array } {
	const dot = s.indexOf('.')
	const type = dot < 1 ? NaN : Number(s.slice(0, dot))
	if (type !== EncType.Rsa2048_OaepSha256_B64 && type !== EncType.Rsa2048_OaepSha1_B64) {
		throw new UnsupportedEncStringError(t('cloudwarden', 'RSA EncString type {type} is not supported', { type: Number.isNaN(type) ? '?' : type }))
	}
	const body = s.slice(dot + 1)
	if (body.includes('|')) throw new UnsupportedEncStringError(t('cloudwarden', 'RSA EncString with MAC (types 5 and 6) is not supported'))
	return { type, data: b64(body) }
}

export function serializeEncString(e: EncString): string {
	const p = [toB64(e.iv), toB64(e.data)]
	if (e.mac) p.push(toB64(e.mac))
	return `${e.type}.${p.join('|')}`
}
