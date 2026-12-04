// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { sha256 } from '@noble/hashes/sha2.js'
import { pick } from '../api/endpoints'
import { parseEncString, toB64 } from './encString'
import type { OrgContext } from './orgKeys'
import { decrypt, symKeyFromBytes, type SymKey } from './symmetric'

export const CipherType = { Login: 1, SecureNote: 2, Card: 3, Identity: 4, SshKey: 5 } as const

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
	/** Chave SSH (tipo 5): chave privada e pública em texto e impressão digital. Somente leitura nesta versão. */
	sshKey?: { privateKey: string; publicKey: string; keyFingerprint: string }
	/** Item de uma organização: lido com a chave da organização e somente leitura nesta versão. */
	organizationId?: string
	organizationName?: string
	collectionIds?: string[]
	readOnly?: boolean
	/** Por que o item é somente leitura: `organization` (chave da organização) ou `type` (tipo de item sem edição, como chave SSH). */
	readOnlyReason?: 'organization' | 'type'
	/** Anexos do item (o nome é decifrado; o arquivo só é baixado e decifrado sob demanda). */
	attachments?: DecryptedAttachment[]
}

export interface DecryptedAttachment { id: string; name: string; size: number; sizeName: string }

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

/**
 * Decifra um item do /api/sync. Se houver `key`, ele é a chave do item (cifrada com a chave do dono: a do usuário,
 * ou a da organização para itens de organização, que só são lidos, nunca regravados).
 */
export async function decryptCipher(raw: Raw, userKey: SymKey, orgs?: ReadonlyMap<string, OrgContext>): Promise<DecryptedCipher> {
	const id = String(pick(raw, 'id') ?? '')
	const type = Number(pick(raw, 'type'))
	const base = { id, type, folderId: (pick<string | null>(raw, 'folderId') ?? null) as string | null, favorite: Boolean(pick(raw, 'favorite')), deletedDate: (pick<string | null>(raw, 'deletedDate') ?? null) as string | null, reprompt: Number(pick(raw, 'reprompt') ?? 0), revisionDate: (pick<string | null>(raw, 'revisionDate') ?? null) as string | null, fields: [] as DecryptedField[] }
	const unavailable = (why: string): DecryptedCipher => ({ ...base, name: t('cloudwarden', '(unavailable)'), notes: '', unavailable: why })

	const orgId = pick<string | null>(raw, 'organizationId') || null
	let owner = userKey
	let orgInfo: Partial<DecryptedCipher> = {}
	if (orgId) {
		const org = orgs?.get(orgId)
		if (!org) return unavailable(t('cloudwarden', 'Organization item: the organization key is not available (pending invitation, disabled organization or unreadable key)'))
		owner = org.key
		const collectionIds = (pick<unknown[]>(raw, 'collectionIds') ?? []).map(String)
		orgInfo = { organizationId: orgId, organizationName: org.name, collectionIds, readOnly: true, readOnlyReason: 'organization' }
	}
	if (![1, 2, 3, 4, 5].includes(type)) return unavailable(t('cloudwarden', 'Item type {type} is not supported', { type }))

	try {
		let key = owner
		const itemKey = pick<string | null>(raw, 'key')
		if (itemKey) key = symKeyFromBytes(await decrypt(parseEncString(itemKey), owner))

		const out: DecryptedCipher = { ...base, ...orgInfo, name: await str(pick(raw, 'name'), key), notes: await str(pick(raw, 'notes'), key) }
		const rawFields = pick<Raw[]>(raw, 'fields') ?? []
		for (let i = 0; i < rawFields.length; i++) {
			const f = rawFields[i]
			const ft = Number(pick(f, 'type') ?? 0)
			out.fields.push({ name: await str(pick(f, 'name'), key), value: await str(pick(f, 'value'), key), hidden: ft === 1, type: ft, rawIndex: i })
		}
		const rawAttachments = pick<Raw[] | null>(raw, 'attachments') ?? []
		if (rawAttachments.length) {
			out.attachments = []
			for (const a of rawAttachments) {
				// Um nome ilegível não esconde o anexo: ele ainda pode ser baixado (só o nome fica genérico).
				let name = ''
				try { name = await str(pick(a, 'fileName'), key) } catch { /* nome ilegível */ }
				out.attachments.push({ id: String(pick(a, 'id') ?? ''), name: name || t('cloudwarden', '(unnamed)'), size: Number(pick(a, 'size') ?? 0) || 0, sizeName: String(pick(a, 'sizeName') ?? '') })
			}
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
		} else if (type === CipherType.SshKey) {
			// Só leitura: regravar a chave sem conferi-la contra um cliente oficial poderia corrompê-la.
			const k = await strings(pick<Raw>(raw, 'sshKey'), ['privateKey', 'publicKey', 'keyFingerprint'], key)
			out.sshKey = { privateKey: k.privateKey, publicKey: k.publicKey, keyFingerprint: k.keyFingerprint }
			out.readOnly = true
			out.readOnlyReason ??= 'type'
		}
		return out
	} catch (e) {
		return unavailable(e instanceof Error ? e.message : t('cloudwarden', 'Failed to decrypt'))
	}
}

/** Coleção de uma organização: o nome vem cifrado com a chave da organização. */
export async function decryptCollection(raw: Raw, orgs: ReadonlyMap<string, OrgContext>): Promise<{ id: string; name: string; organizationId: string } | null> {
	const id = String(pick(raw, 'id') ?? '')
	const organizationId = String(pick(raw, 'organizationId') ?? '')
	const org = orgs.get(organizationId)
	if (!id || !org) return null
	try { return { id, organizationId, name: await str(pick(raw, 'name'), org.key) } } catch { return null }
}

export async function decryptFolderName(raw: Raw, userKey: SymKey): Promise<{ id: string; name: string }> {
	try { return { id: String(pick(raw, 'id')), name: await str(pick(raw, 'name'), userKey) } } catch { return { id: String(pick(raw, 'id')), name: t('cloudwarden', '(unavailable folder)') } }
}


// ---------------------------------------------------------------------------
// Escrita (Fase 2): cifrar itens novos e editar preservando o que o app não conhece.

import { serializeEncString } from './encString'
import { encrypt } from './symmetric'
import { t } from '@nextcloud/l10n'

const te = new TextEncoder()

export interface CipherDraft {
	revisionDate?: string | null
	type: number
	name: string
	notes: string
	favorite: boolean
	folderId: string | null
	login?: { username: string; password: string; totp: string; uris: string[]; uriRawIndexes?: number[] }
	card?: Record<string, string>
	identity?: Record<string, string>
	fields: DecryptedField[]
}

async function enc(v: string | undefined | null, key: SymKey): Promise<string | null> {
	if (v === undefined || v === null || v === '') return null
	return serializeEncString(await encrypt(te.encode(v), key))
}

/** Campos que o servidor calcula/entrega só para leitura: nunca voltam no pedido de escrita. */
const READ_ONLY = ['object', 'revisionDate', 'creationDate', 'deletedDate', 'edit', 'viewPassword', 'permissions', 'organizationUseTotp', 'collectionIds', 'attachments']

function omitKeys(source: Raw, keys: string[]): Raw {
	const omit = new Set(keys.map((name) => name.toLowerCase()))
	return Object.fromEntries(Object.entries(source).filter(([name]) => !omit.has(name.toLowerCase())))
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
			const rawIndex = draft.login.uriRawIndexes?.[i] ?? -1
			const keep = omitKeys(oldUris[rawIndex] ?? {}, ['uri', 'uriChecksum'])
			uris.push({ ...keep, uri: await enc(u, key), uriChecksum: await enc(toB64(sha256(te.encode(u))), key) })
		}
		out.login = { ...omitKeys(old, ['username', 'password', 'totp', 'uris']), username: await enc(draft.login.username, key), password: await enc(draft.login.password, key), totp: await enc(draft.login.totp, key), uris }
	} else if (draft.type === CipherType.SecureNote) {
		out.secureNote = pick(base, 'secureNote') ?? { type: 0 }
	} else if (draft.type === CipherType.Card && draft.card) {
		const next = omitKeys(pick<Raw>(base, 'card') ?? {}, CARD)
		for (const k of CARD) next[k] = await enc(draft.card[k], key)
		out.card = next
	} else if (draft.type === CipherType.Identity && draft.identity) {
		const next = omitKeys(pick<Raw>(base, 'identity') ?? {}, IDENTITY)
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
	const out = omitKeys(base, [...READ_ONLY, 'name', 'notes', 'favorite', 'folderId', 'fields', 'encryptedFor', 'lastKnownRevisionDate',
		(['login', 'secureNote', 'card', 'identity'] as const)[draft.type - 1]])
	out.name = await enc(draft.name, key)
	out.notes = await enc(draft.notes, key)
	out.favorite = draft.favorite
	out.folderId = draft.folderId
	out.fields = await encFields(draft, (pick<Raw[]>(base, 'fields') ?? []) as Raw[], key)
	out.encryptedFor = userId
	out.lastKnownRevisionDate = pick(rawOriginal, 'revisionDate') ?? null
	await applyTypeData(out, draft, base, key)

	// Histórico de senhas, como os clientes oficiais: guarda a senha anterior quando ela muda.
	if (draft.type === CipherType.Login && draft.login && oldPassword !== draft.login.password) {
		out.login = { ...omitKeys(out.login as Raw, ['passwordRevisionDate']), passwordRevisionDate: nowIso }
	}
	if (draft.type === CipherType.Login && draft.login && oldPassword && oldPassword !== draft.login.password) {
		const hist = ((pick<Raw[]>(base, 'passwordHistory') ?? []) as Raw[]).slice(0, 4)
		delete out.PasswordHistory
		out.passwordHistory = [{ password: await enc(oldPassword, key), lastUsedDate: nowIso }, ...hist]
	}
	return out
}

/** Rascunho editável a partir de um item decifrado. */
export function draftFromCipher(c: DecryptedCipher): CipherDraft {
	return {
		revisionDate: c.revisionDate, type: c.type, name: c.name, notes: c.notes, favorite: c.favorite, folderId: c.folderId,
		login: c.login ? { ...c.login, uris: [...c.login.uris], uriRawIndexes: [...c.login.uriRawIndexes] } : undefined,
		card: c.card ? { ...c.card } : undefined,
		identity: c.identity ? { ...c.identity } : undefined,
		fields: c.fields.map((f) => ({ ...f })),
	}
}

/** Cifra um texto com a chave do usuário (nomes de pasta). */
export async function encryptText(v: string, key: SymKey): Promise<string> {
	return serializeEncString(await encrypt(te.encode(v), key))
}
