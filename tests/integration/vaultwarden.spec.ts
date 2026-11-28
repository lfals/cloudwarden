// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Interoperabilidade contra um Vaultwarden REAL (dev). Só roda com CLOUDWARDEN_INTEGRATION=1:
//   CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=dev2@exemplo.com CLOUDWARDEN_PASSWORD='SenhaDeTeste-456' npx vitest run tests/integration
// Usa o próprio código de cifragem do app e a API de verdade; cria e apaga só os itens "interop-*".
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { decryptCipher, draftFromCipher, encryptCipherUpdate, encryptNewCipher, encryptText } from '../../src/crypto/cipher'
import { parseEncString } from '../../src/crypto/encString'
import { decrypt, type SymKey } from '../../src/crypto/symmetric'
import { connect, type Json, type Session } from './helpers'

const BASE = process.env.CLOUDWARDEN_BASE ?? 'http://localhost:8222'
const EMAIL = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const PW = process.env.CLOUDWARDEN_PASSWORD ?? ''

describe.skipIf(!process.env.CLOUDWARDEN_INTEGRATION)('interoperabilidade com o Vaultwarden real', () => {
	let s: Session; let userId = ''; let key: SymKey
	const created: string[] = []; const folders: string[] = []

	const call = (method: string, path: string, body?: Json) => s.call(method, path, body)
	const sync = () => s.sync()
	const itemFromSync = async (id: string) => ((await sync()).ciphers as Json[]).find((c) => c.id === id)!
	const enc = (v: string) => s.enc(v)

	beforeAll(async () => {
		s = await connect(BASE, EMAIL, PW)
		userId = s.userId; key = s.key
	})

	afterAll(async () => {
		for (const id of created) await call('DELETE', `/api/ciphers/${id}`)
		for (const id of folders) await call('DELETE', `/api/folders/${id}`)
	})

	it('criar → sincronizar → decifrar volta exatamente o que foi enviado (4 tipos)', async () => {
		const mk = (over: Json) => ({ name: `interop-${over.type}`, notes: 'nota ção é ü', favorite: false, folderId: null, fields: [{ name: 'campo', value: 'valor', hidden: true, type: 1, rawIndex: null }], ...over })
		const drafts = [
			mk({ type: 1, login: { username: 'u@x.com', password: 'S3nha-ç!', totp: 'JBSWY3DPEHPK3PXP', uris: ['https://a.com', 'https://b.com'] } }),
			mk({ type: 2 }),
			mk({ type: 3, card: { cardholderName: 'LUIS', brand: 'Visa', number: '4111111111111111', expMonth: '12', expYear: '2030', code: '123' } }),
			mk({ type: 4, identity: { firstName: 'Luis', lastName: 'Teste', email: 'l@x.com', city: 'São Paulo', country: 'BR' } }),
		] as never[]
		for (const d of drafts) {
			const r = await call('POST', '/api/ciphers', await encryptNewCipher(d, key, userId))
			expect(r.status, JSON.stringify(r.data).slice(0, 300)).toBe(200)
			created.push(r.data.id as string)
			const back = await decryptCipher(await itemFromSync(r.data.id as string), key)
			expect(back.unavailable).toBeUndefined()
			expect(back).toMatchObject({ name: (d as Json).name, notes: 'nota ção é ü', type: (d as Json).type })
			expect(back.fields[0]).toMatchObject({ name: 'campo', value: 'valor', hidden: true })
			if ((d as Json).login) expect(back.login).toMatchObject((d as Json).login as Json)
			if ((d as Json).card) expect(back.card).toMatchObject((d as Json).card as Json)
			if ((d as Json).identity) expect(back.identity).toMatchObject((d as Json).identity as Json)
		}
	})

	it('editar preserva o que o app não conhece: campo booleano, match da URI, reprompt, histórico de senhas', async () => {
		// Item "como o web vault faria": campos especiais, match da URI, reprompt e histórico já existentes.
		const created0 = await call('POST', '/api/ciphers', {
			type: 1, name: await enc('interop-preservar'), notes: null, favorite: false, folderId: null, organizationId: null, reprompt: 1, encryptedFor: userId,
			fields: [{ type: 0, name: await enc('texto'), value: await enc('v'), linkedId: null }, { type: 2, name: await enc('flag'), value: await enc('true'), linkedId: null }],
			login: { username: await enc('u'), password: await enc('velha'), totp: null, uris: [{ uri: await enc('https://a.com'), match: 3 }] },
			passwordHistory: [{ password: await enc('antiga'), lastUsedDate: '2025-01-01T00:00:00.000Z' }],
		})
		expect(created0.status, JSON.stringify(created0.data).slice(0, 300)).toBe(200)
		const id = created0.data.id as string; created.push(id)

		const raw = await itemFromSync(id)
		const dec0 = await decryptCipher(raw, key)
		const d = draftFromCipher(dec0); d.name = 'interop-preservar (editado)'; d.login!.password = 'nova-senha'
		const body = await encryptCipherUpdate(d, raw, key, userId, dec0.login!.password, new Date().toISOString())
		const upd = await call('PUT', `/api/ciphers/${id}`, body)
		expect(upd.status, JSON.stringify(upd.data).slice(0, 300)).toBe(200)

		const after = await itemFromSync(id)
		const back = await decryptCipher(after, key)
		expect(back.name).toBe('interop-preservar (editado)'); expect(back.login!.password).toBe('nova-senha')
		expect(after.reprompt).toBe(1) // preservado
		expect(((after.login as Json).uris as Json[])[0].match).toBe(3) // preservado
		const fields = after.fields as Json[]
		expect(fields).toHaveLength(2); expect(fields[1].type).toBe(2) // booleano intacto
		expect(await decrypt(parseEncString(fields[1].value as string), key).then((b) => new TextDecoder().decode(b))).toBe('true')
		const hist = after.passwordHistory as Json[]
		expect(hist).toHaveLength(2) // a antiga + a anterior ("velha")
		expect(new TextDecoder().decode(await decrypt(parseEncString(hist[0].password as string), key))).toBe('velha')
	})

	it('refresh token: o servidor aceita o mesmo pedido que o app envia e devolve um access token que funciona', async () => {
		expect(s.refreshToken, 'o servidor deve devolver refresh_token com o scope offline_access').toBeTruthy()
		const r = await fetch(`${BASE}/identity/connect/token`, {
			method: 'POST',
			headers: { 'Bitwarden-Client-Version': '2026.10.1', 'Bitwarden-Client-Name': 'web', 'Device-Type': '14', 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ grant_type: 'refresh_token', client_id: 'web', refresh_token: s.refreshToken }),
		})
		const body = await r.json() as Json
		expect(r.status, JSON.stringify(body).slice(0, 200)).toBe(200)
		expect(typeof body.access_token).toBe('string')
		expect(typeof body.expires_in).toBe('number')
		const sync = await fetch(`${BASE}/api/sync?excludeDomains=true`, { headers: { 'Bitwarden-Client-Version': '2026.10.1', Authorization: `Bearer ${body.access_token as string}` } })
		expect(sync.status).toBe(200)
	})

	it('lixeira → restaurar → excluir definitivamente', async () => {
		const r = await call('POST', '/api/ciphers', await encryptNewCipher({ type: 2, name: 'interop-lixeira', notes: 'x', favorite: false, folderId: null, fields: [] }, key, userId))
		const id = r.data.id as string; created.push(id)
		expect((await call('PUT', `/api/ciphers/${id}/delete`)).status).toBe(200)
		expect((await itemFromSync(id)).deletedDate).not.toBeNull()
		expect((await call('PUT', `/api/ciphers/${id}/restore`)).status).toBe(200)
		expect((await itemFromSync(id)).deletedDate).toBeNull()
		expect((await call('DELETE', `/api/ciphers/${id}`)).status).toBe(200)
		expect(((await sync()).ciphers as Json[]).some((c) => c.id === id)).toBe(false)
		created.splice(created.indexOf(id), 1)
	})

	it('pastas: criar, renomear, item dentro da pasta e excluir a pasta mantém o item', async () => {
		const f = await call('POST', '/api/folders', { name: await encryptText('interop-pasta', key) })
		expect(f.status).toBe(200); const fid = f.data.id as string; folders.push(fid)
		expect((await call('PUT', `/api/folders/${fid}`, { name: await encryptText('interop-pasta-2', key) })).status).toBe(200)
		const c = await call('POST', '/api/ciphers', await encryptNewCipher({ type: 2, name: 'interop-na-pasta', notes: '', favorite: false, folderId: fid, fields: [] }, key, userId))
		created.push(c.data.id as string)
		expect((await call('DELETE', `/api/folders/${fid}`)).status).toBe(200); folders.splice(0, 1)
		const item = await itemFromSync(c.data.id as string)
		expect(item).toBeDefined(); expect(item.folderId).toBeNull() // o item sobrevive, sem pasta
	})

	it('edição com revisão desatualizada: o servidor recusa (ou tolera revisões muito próximas, como documentado)', async () => {
		const r = await call('POST', '/api/ciphers', await encryptNewCipher({ type: 2, name: 'interop-conflito', notes: 'v1', favorite: false, folderId: null, fields: [] }, key, userId))
		const id = r.data.id as string; created.push(id)
		const rawV1 = await itemFromSync(id)
		await new Promise((res) => setTimeout(res, 3000)) // fora da tolerância do servidor
		const d1 = draftFromCipher(await decryptCipher(rawV1, key)); d1.notes = 'v2 (outro cliente)'
		expect((await call('PUT', `/api/ciphers/${id}`, await encryptCipherUpdate(d1, rawV1, key, userId, '', new Date().toISOString()))).status).toBe(200)
		// agora edita partindo da revisão ANTIGA (rawV1): deve ser recusado
		const d2 = draftFromCipher(await decryptCipher(rawV1, key)); d2.notes = 'v3 (cliente desatualizado)'
		const stale = await call('PUT', `/api/ciphers/${id}`, await encryptCipherUpdate(d2, rawV1, key, userId, '', new Date().toISOString()))
		expect(stale.status).toBe(400)
		expect(JSON.stringify(stale.data)).toMatch(/out of date|resync/i)
		// e a versão do outro cliente não foi sobrescrita
		expect((await decryptCipher(await itemFromSync(id), key)).notes).toBe('v2 (outro cliente)')
	}, 20000)
})
