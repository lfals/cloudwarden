// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Cifragem do material do desbloqueio rápido (issue 25). Segredo do PRF → HKDF-SHA256 → AES-256-GCM.
// Texto claro: chave do usuário (64 bytes) ‖ JSON com refresh token e e-mail.

const subtle = () => globalThis.crypto.subtle
const bs = (b: Uint8Array): BufferSource => b as unknown as BufferSource
const enc = new TextEncoder()

export const QUICK_UNLOCK_VERSION = 1
const USER_KEY_BYTES = 64
const INFO = 'cloudwarden quick unlock v1'

export interface QuickPayload { userKey: Uint8Array; refreshToken: string; email: string }

/** Parte do registro que o AES-GCM autentica (AAD): trocar qualquer uma delas faz a abertura falhar. */
export interface QuickBinding { version: number; owner: string; account: string; credentialId: Uint8Array }

export const randomBytes = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n))

export const toBase64Url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** Identificador opaco para indexar registros sem gravar UID nem e-mail em claro. */
export async function opaqueId(...parts: string[]): Promise<string> {
	return toBase64Url(new Uint8Array(await subtle().digest('SHA-256', bs(enc.encode(parts.join('\0'))))))
}

/** Chave de embrulho não exportável. Quem chama zera o segredo do PRF. */
export async function wrappingKey(prfSecret: Uint8Array, salt: Uint8Array): Promise<CryptoKey> {
	const base = await subtle().importKey('raw', bs(prfSecret), 'HKDF', false, ['deriveKey'])
	return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bs(salt), info: bs(enc.encode(INFO)) }, base,
		{ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

const aad = (b: QuickBinding) => enc.encode(JSON.stringify([b.version, b.owner, b.account, toBase64Url(b.credentialId)]))

/** Cada gravação usa um IV novo. A chave do usuário é copiada antes do primeiro await (o chamador pode zerá-la). */
export async function seal(payload: QuickPayload, key: CryptoKey, binding: QuickBinding): Promise<{ iv: Uint8Array; data: Uint8Array }> {
	const rest = enc.encode(JSON.stringify({ refreshToken: payload.refreshToken, email: payload.email }))
	const plain = new Uint8Array(USER_KEY_BYTES + rest.length)
	plain.set(payload.userKey)
	plain.set(rest, USER_KEY_BYTES)
	rest.fill(0)
	const iv = randomBytes(12)
	try {
		const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: bs(iv), additionalData: bs(aad(binding)) }, key, bs(plain)))
		return { iv, data }
	} finally {
		plain.fill(0)
	}
}

/** `userKey` devolvida é uma cópia que o chamador deve zerar. */
export async function open(sealed: { iv: Uint8Array; data: Uint8Array }, key: CryptoKey, binding: QuickBinding): Promise<QuickPayload> {
	const plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: bs(sealed.iv), additionalData: bs(aad(binding)) }, key, bs(sealed.data)))
	try {
		const rest = JSON.parse(new TextDecoder().decode(plain.subarray(USER_KEY_BYTES))) as { refreshToken?: unknown; email?: unknown }
		if (plain.length <= USER_KEY_BYTES || typeof rest.refreshToken !== 'string' || !rest.refreshToken || typeof rest.email !== 'string' || !rest.email) {
			throw new Error('Invalid quick unlock record')
		}
		return { userKey: plain.slice(0, USER_KEY_BYTES), refreshToken: rest.refreshToken, email: rest.email }
	} finally {
		plain.fill(0)
	}
}
