// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { pick } from '../api/endpoints'
import { parseEncString } from './encString'
import { decrypt, symKeyFromBytes, type SymKey } from './symmetric'

export const CipherType = { Login: 1, SecureNote: 2, Card: 3, Identity: 4 } as const

export interface DecryptedField { name: string; value: string; hidden: boolean }
export interface DecryptedCipher {
	id: string
	type: number
	name: string
	folderId: string | null
	favorite: boolean
	notes: string
	/** Item não decifrável nesta versão (organização, tipo desconhecido, erro). Nunca é regravado. */
	unavailable?: string
	login?: { username: string; password: string; totp: string; uris: string[] }
	card?: Record<string, string>
	identity?: Record<string, string>
	fields: DecryptedField[]
}

const td = new TextDecoder()
type Raw = Record<string, unknown>

async function str(v: unknown, key: SymKey): Promise<string> {
	if (typeof v !== 'string' || v === '') return ''
	return td.decode(await decrypt(parseEncString(v), key))
}

async function strings(obj: Raw | undefined, names: string[], key: SymKey): Promise<Record<string, string>> {
	const out: Record<string, string> = {}
	for (const n of names) out[n] = await str(obj ? pick(obj, n) : undefined, key)
	return out
}

const CARD = ['cardholderName', 'brand', 'number', 'expMonth', 'expYear', 'code']
const IDENTITY = ['title', 'firstName', 'middleName', 'lastName', 'email', 'phone', 'company', 'username', 'address1', 'address2', 'city', 'state', 'postalCode', 'country']

/** Decifra um item do /api/sync. Se houver `key`, ele é a chave do item (cifrada com a user key). */
export async function decryptCipher(raw: Raw, userKey: SymKey): Promise<DecryptedCipher> {
	const id = String(pick(raw, 'id') ?? '')
	const type = Number(pick(raw, 'type'))
	const base = { id, type, folderId: (pick<string | null>(raw, 'folderId') ?? null) as string | null, favorite: Boolean(pick(raw, 'favorite')), fields: [] as DecryptedField[] }
	const unavailable = (why: string): DecryptedCipher => ({ ...base, name: '(indisponível)', notes: '', unavailable: why })

	if (pick(raw, 'organizationId')) return unavailable('Item de organização (suporte na Fase 4)')
	if (![1, 2, 3, 4].includes(type)) return unavailable(`Tipo de item ${type} não suportado`)

	try {
		let key = userKey
		const itemKey = pick<string | null>(raw, 'key')
		if (itemKey) key = symKeyFromBytes(await decrypt(parseEncString(itemKey), userKey))

		const out: DecryptedCipher = { ...base, name: await str(pick(raw, 'name'), key), notes: await str(pick(raw, 'notes'), key) }
		for (const f of (pick<Raw[]>(raw, 'fields') ?? [])) {
			out.fields.push({ name: await str(pick(f, 'name'), key), value: await str(pick(f, 'value'), key), hidden: Number(pick(f, 'type')) === 1 })
		}
		if (type === CipherType.Login) {
			const l = (pick<Raw>(raw, 'login') ?? {}) as Raw
			const uris: string[] = []
			for (const u of (pick<Raw[]>(l, 'uris') ?? [])) { const v = await str(pick(u, 'uri'), key); if (v) uris.push(v) }
			out.login = { username: await str(pick(l, 'username'), key), password: await str(pick(l, 'password'), key), totp: await str(pick(l, 'totp'), key), uris }
		} else if (type === CipherType.Card) {
			out.card = await strings(pick<Raw>(raw, 'card'), CARD, key)
		} else if (type === CipherType.Identity) {
			out.identity = await strings(pick<Raw>(raw, 'identity'), IDENTITY, key)
		}
		return out
	} catch (e) {
		return unavailable(e instanceof Error ? e.message : 'Falha ao decifrar')
	}
}

export async function decryptFolderName(raw: Raw, userKey: SymKey): Promise<{ id: string; name: string }> {
	try { return { id: String(pick(raw, 'id')), name: await str(pick(raw, 'name'), userKey) } } catch { return { id: String(pick(raw, 'id')), name: '(pasta indisponível)' } }
}
