// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later
import { masterKey, masterPasswordHash, normalizeEmail, stretchMasterKey } from './kdf'
import { serializeEncString, toB64 } from './encString'
import { encrypt, symKeyFromBytes } from './symmetric'

export interface RegistrationKeys {
	hash: string
	key: string
	publicKey: string
	privateKey: string
}

/** Vaultwarden 1.37 sends a signed token in the web-vault fragment. Never follow the pasted URL. */
export function verificationToken(link: string, email: string): string | null {
	try {
		const url = new URL(link.trim())
		if (!['https:', 'http:'].includes(url.protocol) || !url.hash.startsWith('#/finish-signup/?')) return null
		const params = new URLSearchParams(url.hash.slice('#/finish-signup/?'.length))
		const token = params.get('token')
		if (normalizeEmail(params.get('email') ?? '') !== normalizeEmail(email)) return null
		return token && token.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ? token : null
	} catch {
		return null
	}
}

export function validMasterPassword(password: string): boolean {
	return Array.from(password).length >= 16 && password.length <= 1024
}

/** Fixed Argon2id parameters match the server-side registration contract. */
export async function registrationKeys(email: string, password: string, signal?: AbortSignal): Promise<RegistrationKeys> {
	if (!validMasterPassword(password)) throw new Error('Invalid master password length')
	const guard = () => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError') }
	const subtle = globalThis.crypto.subtle
	const mk = await masterKey(password, normalizeEmail(email), { kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 4 }, signal)
	const rawUserKey = globalThis.crypto.getRandomValues(new Uint8Array(64))
	const userKey = symKeyFromBytes(rawUserKey)
	let stretched: Awaited<ReturnType<typeof stretchMasterKey>> | undefined
	let rawPrivateKey: Uint8Array | undefined
	try {
		guard()
		stretched = await stretchMasterKey(mk)
		const hash = await masterPasswordHash(mk, password)
		const pair = await subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt'])
		guard()
		const publicKey = toB64(new Uint8Array(await subtle.exportKey('spki', pair.publicKey)))
		rawPrivateKey = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey))
		const key = serializeEncString(await encrypt(rawUserKey, stretched))
		const privateKey = serializeEncString(await encrypt(rawPrivateKey, userKey))
		guard()
		return { hash, key, publicKey, privateKey }
	} finally {
		mk.fill(0)
		rawUserKey.fill(0)
		userKey.enc.fill(0)
		userKey.mac.fill(0)
		stretched?.enc.fill(0)
		stretched?.mac.fill(0)
		rawPrivateKey?.fill(0)
	}
}
