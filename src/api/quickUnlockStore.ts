// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Registros do desbloqueio rápido no IndexedDB (o navegador já separa por origem). A chave é
// [hash do UID do Nextcloud, hash do UID + e-mail]: nem o UID nem o e-mail ficam em claro.
import { getCurrentUser } from '@nextcloud/auth'
import { normalizeEmail } from '../crypto/kdf'
import { opaqueId, type QuickBinding } from '../crypto/quickUnlock'
import type { PasskeyKind } from './passkey'

export interface QuickRecord extends QuickBinding {
	prfSalt: Uint8Array
	hkdfSalt: Uint8Array
	iv: Uint8Array
	data: Uint8Array
	createdAt: string
	/** Tentar o desbloqueio rápido sozinho ao abrir o app. Preferência, fora do que o AES-GCM autentica. */
	auto?: boolean
	/** Nome do método no botão. Também fora do que o AES-GCM autentica; ausente vira "passkey". */
	kind?: PasskeyKind
}

const DB = 'cloudwarden'
const STORE = 'quickUnlock'

/** Sem UID do Nextcloud não há isolamento entre usuários: o recurso fica indisponível. */
function currentUid(): string | null {
	try { return getCurrentUser()?.uid || null } catch { return null }
}

export const hasUid = (): boolean => currentUid() !== null

export async function recordIds(email: string): Promise<{ owner: string; account: string } | null> {
	const uid = currentUid()
	return uid ? { owner: await opaqueId(uid), account: await opaqueId(uid, normalizeEmail(email)) } : null
}

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1)
		req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: ['owner', 'account'] }) }
		req.onsuccess = () => resolve(req.result)
		req.onerror = () => reject(req.error)
	})
}

/** Executa numa transação e só resolve depois que ela é confirmada. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> {
	const db = await open()
	try {
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction(STORE, mode)
			let result: T
			tx.oncomplete = () => resolve(result)
			tx.onerror = () => reject(tx.error)
			tx.onabort = () => reject(tx.error)
			work(tx.objectStore(STORE), (value) => { result = value })
		})
	} finally {
		db.close()
	}
}

export const putRecord = (record: QuickRecord) => run<void>('readwrite', (store) => { store.put(record) })

/**
 * Regrava só se o registro daquela credencial ainda existe: desativar não pode ser desfeito por uma renovação atrasada.
 * A preferência `auto` é a gravada agora, não a de quando a sessão abriu.
 */
export const replaceRecord = (record: QuickRecord) => run<void>('readwrite', (store) => {
	const req = store.get([record.owner, record.account])
	req.onsuccess = () => {
		const current = req.result as QuickRecord | undefined
		if (current && String(current.credentialId) === String(record.credentialId)) store.put({ ...record, auto: current.auto })
	}
})

/** false quando o registro já não existe (desativado em outra aba). */
export const setRecordAuto = (owner: string, account: string, auto: boolean) => run<boolean>('readwrite', (store, done) => {
	const req = store.get([owner, account])
	req.onsuccess = () => {
		done(Boolean(req.result))
		if (req.result) store.put({ ...(req.result as QuickRecord), auto })
	}
})

/** O que está gravado agora: a cópia em memória de uma aba pode ter sido desativada ou regravada por outra. */
export const readRecord = (owner: string, account: string) => run<QuickRecord | null>('readonly', (store, done) => {
	const req = store.get([owner, account])
	req.onsuccess = () => done((req.result as QuickRecord | undefined) ?? null)
})

/** Apaga só se o gravado ainda é este mesmo (credencial e gravação): uma recusa atrasada não leva um registro mais novo. */
export const deleteSameRecord = (record: QuickRecord) => run<boolean>('readwrite', (store, done) => {
	const req = store.get([record.owner, record.account])
	req.onsuccess = () => {
		const current = req.result as QuickRecord | undefined
		const same = current !== undefined && String(current.credentialId) === String(record.credentialId) && String(current.iv) === String(record.iv)
		done(same)
		if (same) store.delete([record.owner, record.account])
	}
})

export const deleteRecord = (owner: string, account: string) => run<void>('readwrite', (store) => { store.delete([owner, account]) })

/** Apaga todos os registros deste usuário do Nextcloud neste navegador (o administrador desligou o recurso). */
export async function deleteOwnRecords(): Promise<void> {
	const uid = currentUid()
	if (!uid) return
	const owner = await opaqueId(uid)
	await run<void>('readwrite', (store) => {
		const req = store.getAll()
		req.onsuccess = () => {
			for (const r of req.result as QuickRecord[]) if (r.owner === owner) store.delete([r.owner, r.account])
		}
	})
}

/**
 * Registro a oferecer na tela de desbloqueio: o do e-mail informado; sem ele, o único deste usuário do
 * Nextcloud (o e-mail do cofre pode ser diferente do que veio preenchido). `strict` exige o e-mail.
 */
export async function findRecord(email: string, strict = false): Promise<QuickRecord | null> {
	const ids = await recordIds(email)
	if (!ids) return null
	const all = await run<QuickRecord[]>('readonly', (store, done) => {
		const req = store.getAll()
		req.onsuccess = () => done(req.result as QuickRecord[])
	})
	const mine = all.filter((r) => r.owner === ids.owner)
	return mine.find((r) => r.account === ids.account) ?? (!strict && mine.length === 1 ? mine[0] : null)
}
