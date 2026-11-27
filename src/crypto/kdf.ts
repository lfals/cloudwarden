// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

const enc = new TextEncoder()
const subtle = () => globalThis.crypto.subtle
const bs = (b: Uint8Array): BufferSource => b as unknown as BufferSource

export const normalizeEmail = (email: string): string => email.trim().toLowerCase()

export const PBKDF2_MIN_ITERATIONS = 100_000

export async function pbkdf2Sha256(password: Uint8Array, salt: Uint8Array, iterations: number, length = 32): Promise<Uint8Array> {
	const key = await subtle().importKey('raw', bs(password), 'PBKDF2', false, ['deriveBits'])
	const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bs(salt), iterations }, key, length * 8)
	return new Uint8Array(bits)
}

/** Master key via PBKDF2-SHA256 (salt = e-mail normalizado). Recusa iterações abaixo do piso. */
export async function masterKeyPbkdf2(password: string, email: string, iterations: number): Promise<Uint8Array> {
	if (iterations < PBKDF2_MIN_ITERATIONS) throw new Error('Parâmetros de KDF abaixo do piso de segurança')
	return pbkdf2Sha256(enc.encode(password), enc.encode(normalizeEmail(email)), iterations)
}

/** Hash enviado ao servidor: PBKDF2(masterKey, salt = senha, 1 iteração), em base64. */
export async function masterPasswordHash(masterKey: Uint8Array, password: string): Promise<string> {
	const h = await pbkdf2Sha256(masterKey, enc.encode(password), 1)
	return btoa(String.fromCharCode(...h))
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
	const k = await subtle().importKey('raw', bs(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
	return new Uint8Array(await subtle().sign('HMAC', k, bs(data)))
}

/** HKDF-Expand (RFC 5869) sem Extract, como o Bitwarden usa. Não usar o HKDF do WebCrypto (D1). */
export async function hkdfExpand(prk: Uint8Array, info: string, length: number): Promise<Uint8Array> {
	const infoB = enc.encode(info)
	const out = new Uint8Array(length)
	let prev = new Uint8Array(0)
	for (let i = 1, pos = 0; pos < length; i++) {
		const input = new Uint8Array(prev.length + infoB.length + 1)
		input.set(prev); input.set(infoB, prev.length); input[input.length - 1] = i
		prev = await hmac(prk, input)
		out.set(prev.subarray(0, Math.min(prev.length, length - pos)), pos)
		pos += prev.length
	}
	return out
}

/** Stretched master key: enc (32) ‖ mac (32). */
export async function stretchMasterKey(masterKey: Uint8Array): Promise<{ enc: Uint8Array; mac: Uint8Array }> {
	return { enc: await hkdfExpand(masterKey, 'enc', 32), mac: await hkdfExpand(masterKey, 'mac', 32) }
}
