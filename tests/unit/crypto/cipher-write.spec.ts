// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { decryptCipher, draftFromCipher, encryptCipherUpdate, encryptNewCipher, type CipherDraft } from '../../../src/crypto/cipher'
import { parseEncString, serializeEncString } from '../../../src/crypto/encString'
import { decrypt, encrypt, symKeyFromBytes } from '../../../src/crypto/symmetric'

const userKey = symKeyFromBytes(new Uint8Array(64).map((_, i) => (i * 11 + 3) % 256))
const USER = '5bb6c81e-e311-4e14-b508-d81f3f9701b7'
const enc = async (v: string, k = userKey) => serializeEncString(await encrypt(new TextEncoder().encode(v), k))
const dec = async (s: string, k = userKey) => new TextDecoder().decode(await decrypt(parseEncString(s), k))

const loginDraft = (): CipherDraft => ({ type: 1, name: 'Site', notes: 'nota', favorite: true, folderId: 'pasta-1', login: { username: 'u', password: 'p1', totp: 'JBSWY3DPEHPK3PXP', uris: ['https://a.com', 'https://b.com'] }, fields: [{ name: 'pin', value: '1234', hidden: true, type: 1, rawIndex: null }] })

describe('encryptNewCipher', () => {
	it('cifra tudo e volta igual ao decifrar (ida e volta)', async () => {
		const req = await encryptNewCipher(loginDraft(), userKey, USER)
		expect(req.encryptedFor).toBe(USER); expect(req.organizationId).toBeNull(); expect(req.reprompt).toBe(0)
		expect(JSON.stringify(req)).not.toMatch(/octocat|JBSW|1234|https:\/\/a\.com/) // nada em claro
		const back = await decryptCipher({ ...req, id: 'x' }, userKey)
		expect(back).toMatchObject({ name: 'Site', notes: 'nota', favorite: true, folderId: 'pasta-1', login: { username: 'u', password: 'p1', totp: 'JBSWY3DPEHPK3PXP', uris: ['https://a.com', 'https://b.com'] } })
		expect(back.fields[0]).toMatchObject({ name: 'pin', value: '1234', hidden: true })
	})
	it('preserva uma nota grande na ida e volta', async () => {
		const notes = 'ç'.repeat(200_000)
		const body = await encryptNewCipher({ ...loginDraft(), notes }, userKey, USER)
		expect((await decryptCipher(body, userKey)).notes).toBe(notes)
	})
	it('campos vazios viram null (como os clientes oficiais)', async () => {
		const d = loginDraft(); d.notes = ''; d.login!.totp = ''
		const req = await encryptNewCipher(d, userKey, USER)
		expect(req.notes).toBeNull(); expect((req.login as Record<string, unknown>).totp).toBeNull()
	})
	it('cartão, identidade e nota segura', async () => {
		const card = await encryptNewCipher({ type: 3, name: 'C', notes: '', favorite: false, folderId: null, card: { number: '4111', code: '123', brand: 'Visa', cardholderName: 'L', expMonth: '1', expYear: '2030' }, fields: [] }, userKey, USER)
		expect((await decryptCipher({ ...card, id: 'c' }, userKey)).card).toMatchObject({ number: '4111', code: '123', brand: 'Visa' })
		const id = await encryptNewCipher({ type: 4, name: 'I', notes: '', favorite: false, folderId: null, identity: { firstName: 'Luis', city: 'SP' }, fields: [] }, userKey, USER)
		expect((await decryptCipher({ ...id, id: 'i' }, userKey)).identity).toMatchObject({ firstName: 'Luis', city: 'SP' })
		const note = await encryptNewCipher({ type: 2, name: 'N', notes: 'segredo', favorite: false, folderId: null, fields: [] }, userKey, USER)
		expect(note.secureNote).toEqual({ type: 0 }); expect((await decryptCipher({ ...note, id: 'n' }, userKey)).notes).toBe('segredo')
	})
})

async function serverItem(extra: Record<string, unknown> = {}, k = userKey) {
	return {
		id: 'item-1', type: 1, organizationId: null, folderId: 'pasta-1', favorite: false, reprompt: 1,
		name: await enc('Antigo', k), notes: null, revisionDate: '2026-11-27T10:00:00.000000Z', creationDate: '2026-01-01T00:00:00Z', deletedDate: null,
		object: 'cipherDetails', edit: true, viewPassword: true, permissions: { delete: true }, collectionIds: [], attachments: [{ id: 'a1', fileName: 'x' }],
		login: { username: await enc('u', k), password: await enc('velha', k), totp: null, uris: [{ uri: await enc('https://a.com', k), match: 3, uriChecksum: 'abc' }], fido2Credentials: [{ credentialId: 'zzz' }] },
		fields: [{ type: 0, name: await enc('texto', k), value: await enc('v', k), linkedId: null }, { type: 2, name: await enc('flag', k), value: await enc('true', k), linkedId: null }, { type: 3, name: null, value: null, linkedId: 101 }],
		passwordHistory: [{ password: await enc('antiguíssima', k), lastUsedDate: '2025-01-01T00:00:00Z' }],
		campoDesconhecidoDoFuturo: { x: 1 },
		...extra,
	}
}

describe('encryptCipherUpdate (preserva o que o app não conhece)', () => {
	it('troca só o editado e mantém desconhecidos, reprompt, match, fido2, tipos 2/3 e histórico', async () => {
		const raw = await serverItem()
		const dec0 = await decryptCipher(raw, userKey)
		const d = draftFromCipher(dec0); d.name = 'Novo nome'; d.login!.password = 'nova'
		const req = await encryptCipherUpdate(d, raw, userKey, USER, dec0.login!.password, '2026-11-27T12:00:00Z')

		expect(await dec(req.name as string)).toBe('Novo nome')
		const login = req.login as Record<string, unknown>
		expect(await dec(login.password as string)).toBe('nova')
		expect(login.fido2Credentials).toEqual([{ credentialId: 'zzz' }]) // intacto
		const uri = (login.uris as Record<string, unknown>[])[0]
		expect(uri.match).toBe(3)
		expect(await dec(uri.uriChecksum as string)).toBe(createHash('sha256').update('https://a.com').digest('base64'))
		expect(login.passwordRevisionDate).toBe('2026-11-27T12:00:00Z')
		expect(req.reprompt).toBe(1)
		expect(req.campoDesconhecidoDoFuturo).toEqual({ x: 1 })
		const fields = req.fields as Record<string, unknown>[]
		expect(fields).toHaveLength(3); expect(fields[1]).toEqual(raw.fields[1]); expect(fields[2]).toEqual(raw.fields[2]) // booleano e vinculado idênticos
		expect(req.lastKnownRevisionDate).toBe('2026-11-27T10:00:00.000000Z'); expect(req.encryptedFor).toBe(USER)
	})
	it('preserva arquivo e correspondência da URI sobrevivente, inclusive com lacunas', async () => {
		const raw = await serverItem({ archivedDate: '2026-11-10T10:00:00Z' })
		raw.login.uris.push({ uri: '', match: 0, uriChecksum: '' }, { uri: await enc('https://b.com'), match: 5, uriChecksum: '' })
		const draft = draftFromCipher(await decryptCipher(raw, userKey))
		draft.login!.uris.shift()
		draft.login!.uriRawIndexes!.shift()
		draft.login!.uris.push('https://c.com')
		const req = await encryptCipherUpdate(draft, raw, userKey, USER, 'velha', 'now')
		const uris = (req.login as { uris: { match?: number }[] }).uris
		expect(uris.map((u) => u.match)).toEqual([5, undefined])
		expect(req.archivedDate).toBe('2026-11-10T10:00:00Z')
	})
	it('remove os campos só de leitura do pedido', async () => {
		const req = await encryptCipherUpdate(draftFromCipher(await decryptCipher(await serverItem(), userKey)), await serverItem(), userKey, USER, 'velha', 'now')
		for (const k of ['object', 'revisionDate', 'creationDate', 'deletedDate', 'edit', 'viewPassword', 'permissions', 'collectionIds', 'attachments']) expect(req).not.toHaveProperty(k)
	})
	it('histórico: acrescenta a senha anterior (no máximo 5) só quando a senha muda', async () => {
		const raw = await serverItem()
		const d0 = draftFromCipher(await decryptCipher(raw, userKey))
		const same = await encryptCipherUpdate(d0, raw, userKey, USER, 'velha', 'now')
		expect((same.passwordHistory as unknown[])).toHaveLength(1) // não mudou: histórico igual

		d0.login!.password = 'nova'
		const changed = await encryptCipherUpdate(d0, raw, userKey, USER, 'velha', '2026-11-27T12:00:00Z')
		const h = changed.passwordHistory as { password: string; lastUsedDate: string }[]
		expect(h).toHaveLength(2); expect(await dec(h[0].password)).toBe('velha'); expect(h[0].lastUsedDate).toBe('2026-11-27T12:00:00Z')
		const many = await serverItem({ passwordHistory: await Promise.all([1, 2, 3, 4, 5].map(async (n) => ({ password: await enc('h' + n), lastUsedDate: 'x' }))) })
		expect(((await encryptCipherUpdate(d0, many, userKey, USER, 'velha', 'now')).passwordHistory as unknown[])).toHaveLength(5)
	})
	it('item com chave própria (cipher.key): cifra com a MESMA chave do item e mantém `key`', async () => {
		const itemRaw = new Uint8Array(64).map((_, i) => 255 - i)
		const itemKey = symKeyFromBytes(itemRaw)
		const raw = await serverItem({ key: serializeEncString(await encrypt(itemRaw, userKey)) }, itemKey)
		const d = draftFromCipher(await decryptCipher(raw, userKey)); d.name = 'Com chave'
		const req = await encryptCipherUpdate(d, raw, userKey, USER, 'velha', 'now')
		expect((req as Record<string, unknown>).key).toBe((raw as Record<string, unknown>).key)
		expect(await dec(req.name as string, itemKey)).toBe('Com chave')
		await expect(dec(req.name as string, userKey)).rejects.toThrow() // NÃO foi cifrado com a chave do usuário
	})
	it('o original não é alterado (cópia profunda)', async () => {
		const raw = await serverItem(); const snap = JSON.stringify(raw)
		const d = draftFromCipher(await decryptCipher(raw, userKey)); d.name = 'X'; d.fields = []
		await encryptCipherUpdate(d, raw, userKey, USER, 'velha', 'now')
		expect(JSON.stringify(raw)).toBe(snap)
	})
	it('apagar o campo do tipo 2/3 da lista o remove; campo novo é acrescentado', async () => {
		const raw = await serverItem(); const d = draftFromCipher(await decryptCipher(raw, userKey))
		d.fields = [d.fields[0], { name: 'novo', value: 'v', hidden: false, type: 0, rawIndex: null }]
		const f = (await encryptCipherUpdate(d, raw, userKey, USER, 'velha', 'now')).fields as Record<string, unknown>[]
		expect(f).toHaveLength(2); expect(await dec(f[1].name as string)).toBe('novo')
	})
})
