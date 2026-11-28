// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { sha256 } from '@noble/hashes/sha2.js'
import { pick } from '../api/endpoints'
import { parseEncString } from './encString'
import { decrypt, symKeyFromBytes, type SymKey } from './symmetric'

export const CipherType = { Login: 1, SecureNote: 2, Card: 3, Identity: 4 } as const

/** `type`: 0 texto, 1 oculto, 2 booleano, 3 vinculado. `rawIndex`: posição no item original (para preservar tipos 2/3 ao editar). */
export interface DecryptedField { name: string; value: string; hidden: boolean; type: number; rawIndex: number | null }
export interface DecryptedCipher {
	id: string
	type: number
	name: string
	folderId: string | null
	favorite: boolean
	notes: string
	/** Data de envio à lixeira (ISO) ou null. */
	deletedDate: string | null
	/** Item não decifrável nesta versão (organização, tipo desconhecido, erro). Nunca é regravado. */
	unavailable?: string
	login?: { username: string; password: string; totp: string; uris: string[]; /** Posição de cada URI exibida no item original do servidor (URIs vazias são puladas). */ uriRawIndexes: number[] }
	card?: Record<string, string>
	identity?: Record<string, string>
	fields: DecryptedField[]
	/** 1 = pede a senha mestra de novo para ver/copiar/editar (reprompt). */
	reprompt: number
	/** Revisão do servidor com que este item foi lido (base de uma edição). */
	revisionDate: string | null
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
	const base = { id, type, folderId: (pick<string | null>(raw, 'folderId') ?? null) as string | null, favorite: Boolean(pick(raw, 'favorite')), deletedDate: (pick<string | null>(raw, 'deletedDate') ?? null) as string | null, reprompt: Number(pick(raw, 'reprompt') ?? 0), revisionDate: (pick<string | null>(raw, 'revisionDate') ?? null) as string | null, fields: [] as DecryptedField[] }
	const unavailable = (why: string): DecryptedCipher => ({ ...base, name: '(indisponível)', notes: '', unavailable: why })

	if (pick(raw, 'organizationId')) return unavailable('Item de organização (suporte na Fase 4)')
	if (![1, 2, 3, 4].includes(type)) return unavailable(`Tipo de item ${type} não suportado`)

	try {
		let key = userKey
		const itemKey = pick<string | null>(raw, 'key')
		if (itemKey) key = symKeyFromBytes(await decrypt(parseEncString(itemKey), userKey))

		const out: DecryptedCipher = { ...base, name: await str(pick(raw, 'name'), key), notes: await str(pick(raw, 'notes'), key) }
		const rawFields = pick<Raw[]>(raw, 'fields') ?? []
		for (let i = 0; i < rawFields.length; i++) {
			const f = rawFields[i]
			const ft = Number(pick(f, 'type') ?? 0)
			out.fields.push({ name: await str(pick(f, 'name'), key), value: await str(pick(f, 'value'), key), hidden: ft === 1, type: ft, rawIndex: i })
		}
		if (type === CipherType.Login) {
			const l = (pick<Raw>(raw, 'login') ?? {}) as Raw
			const uris: string[] = []
			const uriRawIndexes: number[] = []
			const rawUris = pick<Raw[]>(l, 'uris') ?? []
			for (let i = 0; i < rawUris.length; i++) { const v = await str(pick(rawUris[i], 'uri'), key); if (v) { uris.push(v); uriRawIndexes.push(i) } }
			out.login = { username: await str(pick(l, 'username'), key), password: await str(pick(l, 'password'), key), totp: await str(pick(l, 'totp'), key), uris, uriRawIndexes }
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


// ---------------------------------------------------------------------------
// Escrita (Fase 2): cifrar itens novos e editar preservando o que o app não conhece.

import { serializeEncString } from './encString'
import { encrypt } from './symmetric'

const te = new TextEncoder()

export interface CipherDraft {
	type: number
	name: string
	notes: string
	favorite: boolean
	folderId: string | null
	login?: { username: string; password: string; totp: string; uris: string[] }
	card?: Record<string, string>
	identity?: Record<string, string>
	fields: DecryptedField[]
}

async function enc(v: string | undefined | null, key: SymKey): Promise<string | null> {
	if (v === undefined || v === null || v === '') return null
	return serializeEncString(await encrypt(te.encode(v), key))
}

/** Campos que o servidor calcula/entrega só para leitura: nunca voltam no pedido de escrita. */
const READ_ONLY = ['object', 'revisionDate', 'creationDate', 'deletedDate', 'archivedDate', 'edit', 'viewPassword', 'permissions', 'organizationUseTotp', 'collectionIds', 'attachments']

function stripReadOnly(o: Raw): Raw {
	const out: Raw = {}
	for (const [k, v] of Object.entries(o)) if (!READ_ONLY.some((r) => r.toLowerCase() === k.toLowerCase())) out[k] = v
	return out
}

async function encFields(draft: CipherDraft, rawFields: Raw[], key: SymKey): Promise<Raw[]> {
	const out: Raw[] = []
	for (const f of draft.fields) {
		if ((f.type === 2 || f.type === 3) && f.rawIndex !== null && rawFields[f.rawIndex]) {
			out.push(structuredClone(rawFields[f.rawIndex])) // booleano/vinculado: o app não os edita, mantém intactos
		} else if (f.name.trim() || f.value) {
			out.push({ type: f.hidden ? 1 : 0, name: await enc(f.name, key), value: await enc(f.value, key), linkedId: null })
		}
	}
	return out
}

async function applyTypeData(out: Raw, draft: CipherDraft, base: Raw, key: SymKey): Promise<void> {
	if (draft.type === CipherType.Login && draft.login) {
		const old = (pick<Raw>(base, 'login') ?? {}) as Raw
		const oldUris = (pick<Raw[]>(old, 'uris') ?? []) as Raw[]
		const uris: Raw[] = []
		for (let i = 0; i < draft.login.uris.length; i++) {
			const u = draft.login.uris[i].trim()
			if (!u) continue
			const { uriChecksum: _c, UriChecksum: _C, ...keep } = (oldUris[i] ?? {}) as Raw // preserva `match`; o checksum antigo deixa de valer
			uris.push({ ...keep, uri: await enc(u, key) })
		}
		out.login = { ...old, username: await enc(draft.login.username, key), password: await enc(draft.login.password, key), totp: await enc(draft.login.totp, key), uris }
	} else if (draft.type === CipherType.SecureNote) {
		out.secureNote = pick(base, 'secureNote') ?? { type: 0 }
	} else if (draft.type === CipherType.Card && draft.card) {
		const next: Raw = { ...((pick<Raw>(base, 'card') ?? {}) as Raw) }
		for (const k of CARD) next[k] = await enc(draft.card[k], key)
		out.card = next
	} else if (draft.type === CipherType.Identity && draft.identity) {
		const next: Raw = { ...((pick<Raw>(base, 'identity') ?? {}) as Raw) }
		for (const k of IDENTITY) next[k] = await enc(draft.identity[k], key)
		out.identity = next
	}
}

/** Pedido de criação (POST /api/ciphers). Itens novos usam a chave do usuário diretamente. */
export async function encryptNewCipher(draft: CipherDraft, userKey: SymKey, userId: string): Promise<Raw> {
	const out: Raw = {
		type: draft.type, name: await enc(draft.name, userKey), notes: await enc(draft.notes, userKey),
		favorite: draft.favorite, folderId: draft.folderId, organizationId: null, reprompt: 0,
		fields: await encFields(draft, [], userKey), encryptedFor: userId,
	}
	await applyTypeData(out, draft, {}, userKey)
	return out
}

/**
 * Pedido de edição (PUT /api/ciphers/{id}). Parte do item ORIGINAL do servidor e troca só o que foi editado:
 * `fields` de tipo 2/3, `passwordHistory`, `fido2Credentials`, `reprompt`, `match` das URIs etc. seguem intactos.
 * `lastKnownRevisionDate` é a revisão que o usuário viu: o servidor recusa se outro cliente editou antes.
 */
export async function encryptCipherUpdate(draft: CipherDraft, rawOriginal: Raw, userKey: SymKey, userId: string, oldPassword: string, nowIso: string): Promise<Raw> {
	let key = userKey
	const itemKey = pick<string | null>(rawOriginal, 'key')
	if (itemKey) key = symKeyFromBytes(await decrypt(parseEncString(itemKey), userKey)) // item com chave própria: reusa a mesma

	const base = structuredClone(rawOriginal)
	const out = stripReadOnly(base)
	out.name = await enc(draft.name, key)
	out.notes = await enc(draft.notes, key)
	out.favorite = draft.favorite
	out.folderId = draft.folderId
	out.fields = await encFields(draft, (pick<Raw[]>(base, 'fields') ?? []) as Raw[], key)
	out.encryptedFor = userId
	out.lastKnownRevisionDate = pick(rawOriginal, 'revisionDate') ?? null
	await applyTypeData(out, draft, base, key)

	// Histórico de senhas, como os clientes oficiais: guarda a senha anterior quando ela muda.
	if (draft.type === CipherType.Login && draft.login && oldPassword && oldPassword !== draft.login.password) {
		const hist = ((pick<Raw[]>(base, 'passwordHistory') ?? []) as Raw[]).slice(0, 4)
		out.passwordHistory = [{ password: await enc(oldPassword, key), lastUsedDate: nowIso }, ...hist]
	}
	return out
}

/** Rascunho editável a partir de um item decifrado. */
export function draftFromCipher(c: DecryptedCipher): CipherDraft {
	return {
		type: c.type, name: c.name, notes: c.notes, favorite: c.favorite, folderId: c.folderId,
		login: c.login ? { ...c.login, uris: [...c.login.uris] } : undefined,
		card: c.card ? { ...c.card } : undefined,
		identity: c.identity ? { ...c.identity } : undefined,
		fields: c.fields.map((f) => ({ ...f })),
	}
}

/** Cifra um texto com a chave do usuário (nomes de pasta). */
export async function encryptText(v: string, key: SymKey): Promise<string> {
	return serializeEncString(await encrypt(te.encode(v), key))
}
