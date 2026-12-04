// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { pick } from '../api/endpoints'
import { EncType, parseEncString, serializeEncString, UnsupportedEncStringError, type EncString } from './encString'
import type { OrgContext } from './orgKeys'
import { decrypt, encrypt, symKeyFromBytes, type SymKey } from './symmetric'
import { t } from '@nextcloud/l10n'

/** Tamanho máximo de um anexo em claro. O proxy limita o arquivo cifrado a 32 MiB (cifrar acrescenta ~49 bytes). */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

type Raw = Record<string, unknown>

/**
 * Chave com a qual os campos do item (e a chave de cada anexo) são cifrados: a chave própria do item (`cipher.key`),
 * se houver, senão a do dono (a do usuário ou a da organização).
 */
export async function cipherKeyOf(raw: Raw, userKey: SymKey, orgs?: ReadonlyMap<string, OrgContext>): Promise<SymKey> {
	const orgId = pick<string | null>(raw, 'organizationId') || null
	let owner = userKey
	if (orgId) {
		const org = orgs?.get(orgId)
		if (!org) throw new Error(t('cloudwarden', 'Organization key unavailable'))
		owner = org.key
	}
	const itemKey = pick<string | null>(raw, 'key')
	return itemKey ? symKeyFromBytes(await decrypt(parseEncString(itemKey), owner)) : owner
}

/** Arquivo cifrado do Bitwarden: `[tipo 2][iv 16][mac 32][dados]`. */
export function parseEncBuffer(buf: Uint8Array): EncString {
	if (buf.length < 1 + 16 + 32 + 16) throw new UnsupportedEncStringError(t('cloudwarden', 'Attachment file is too short'))
	if (buf[0] !== EncType.AesCbc256_HmacSha256_B64) throw new UnsupportedEncStringError(t('cloudwarden', 'Attachment with encryption type {type} is not supported', { type: buf[0] }))
	return { type: 2, iv: buf.slice(1, 17), mac: buf.slice(17, 49), data: buf.slice(49) }
}

export function serializeEncBuffer(e: EncString): Uint8Array {
	if (!e.mac) throw new Error(t('cloudwarden', 'Attachment without MAC'))
	const out = new Uint8Array(1 + 16 + 32 + e.data.length)
	out[0] = 2
	out.set(e.iv, 1); out.set(e.mac, 17); out.set(e.data, 49)
	return out
}

/**
 * Decifra o arquivo de um anexo. A chave do anexo (`att.key`) vem cifrada com a chave do item; anexos antigos, sem
 * essa chave, usam a chave do item diretamente.
 */
export async function decryptAttachmentFile(att: Raw, cipherKey: SymKey, encFile: Uint8Array): Promise<Uint8Array> {
	const encKey = pick<string | null>(att, 'key')
	let fileKey = cipherKey
	let raw: Uint8Array | undefined
	try {
		if (encKey) { raw = await decrypt(parseEncString(encKey), cipherKey); fileKey = symKeyFromBytes(raw) }
		return await decrypt(parseEncBuffer(encFile), fileKey)
	} finally {
		raw?.fill(0)
		if (fileKey !== cipherKey) { fileKey.enc.fill(0); fileKey.mac.fill(0) }
	}
}

export interface PreparedAttachment {
	/** Corpo do pedido de metadados (`POST …/attachment/v2`). */
	meta: { key: string; fileName: string; fileSize: number; adminRequest: false }
	/** Arquivo cifrado, que vai como corpo bruto para o proxy. */
	file: Uint8Array
}

/** Cifra um arquivo e seus metadados com uma chave de anexo nova (64 bytes aleatórios), cifrada com a chave do item. */
export async function prepareAttachment(plain: Uint8Array, fileName: string, cipherKey: SymKey): Promise<PreparedAttachment> {
	const raw = globalThis.crypto.getRandomValues(new Uint8Array(64))
	const attKey = symKeyFromBytes(raw)
	try {
		const file = serializeEncBuffer(await encrypt(plain, attKey))
		return {
			meta: {
				key: serializeEncString(await encrypt(raw, cipherKey)),
				fileName: serializeEncString(await encrypt(new TextEncoder().encode(fileName), cipherKey)),
				fileSize: file.length,
				adminRequest: false,
			},
			file,
		}
	} finally {
		raw.fill(0); attKey.enc.fill(0); attKey.mac.fill(0)
	}
}
