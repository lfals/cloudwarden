// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EncString } from './encString'
import { EncType } from './encString'
import { t } from '@nextcloud/l10n'

const subtle = () => globalThis.crypto.subtle
const bs = (b: Uint8Array): BufferSource => b as unknown as BufferSource

export interface SymKey { enc: Uint8Array; mac: Uint8Array }

export function symKeyFromBytes(b: Uint8Array): SymKey {
	if (b.length !== 64) throw new Error(t('cloudwarden', 'Invalid symmetric key (expected 64 bytes)'))
	return { enc: b.slice(0, 32), mac: b.slice(32) }
}

/** O MAC não confere: a chave não é a que cifrou (ou o texto foi alterado). A mensagem é traduzida para a UI. */
export class InvalidMacError extends Error {
	constructor() { super(t('cloudwarden', 'Invalid MAC')) }
}

/** Decifra tipo 2 (AES-256-CBC + HMAC). Verifica o MAC antes, em tempo constante (crypto.subtle.verify). */
export async function decrypt(e: EncString, key: SymKey): Promise<Uint8Array> {
	if (e.type !== EncType.AesCbc256_HmacSha256_B64 || !e.mac) throw new Error(t('cloudwarden', 'EncString type cannot be decrypted here'))
	const macKey = await subtle().importKey('raw', bs(key.mac), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
	const signed = new Uint8Array(e.iv.length + e.data.length)
	signed.set(e.iv); signed.set(e.data, e.iv.length)
	if (!(await subtle().verify('HMAC', macKey, bs(e.mac), bs(signed)))) throw new InvalidMacError()
	const k = await subtle().importKey('raw', bs(key.enc), { name: 'AES-CBC' }, false, ['decrypt'])
	return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: bs(e.iv) }, k, bs(e.data)))
}

export async function encrypt(plain: Uint8Array, key: SymKey): Promise<EncString> {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(16))
	const k = await subtle().importKey('raw', bs(key.enc), { name: 'AES-CBC' }, false, ['encrypt'])
	const data = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: bs(iv) }, k, bs(plain)))
	const macKey = await subtle().importKey('raw', bs(key.mac), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
	const signed = new Uint8Array(iv.length + data.length)
	signed.set(iv); signed.set(data, iv.length)
	const mac = new Uint8Array(await subtle().sign('HMAC', macKey, bs(signed)))
	return { type: EncType.AesCbc256_HmacSha256_B64, iv, data, mac }
}
