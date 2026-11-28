// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Issue 22: alterna edições entre o app (este código) e o cliente oficial `bw` CLI. Fases, dirigidas por
// scripts/interop-bw.sh via COFRE_PHASE e COFRE_STATE_FILE:
//   create     o app cria um item com campos que ele não edita (reprompt, match de URI, campo booleano)
//   after-bw   o `bw` editou; o app confere as edições do bw e os campos preservados, e então edita
//   cleanup    apaga o item
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decryptCipher, draftFromCipher, encryptCipherUpdate, encryptNewCipher } from '../../src/crypto/cipher'
import { connect, type Json } from './helpers'

const PHASE = process.env.COFRE_PHASE
const STATE = process.env.COFRE_STATE_FILE ?? ''
const session = () => connect(process.env.COFRE_BASE ?? 'http://localhost:8222', process.env.COFRE_EMAIL ?? '', process.env.COFRE_PASSWORD ?? '', 'interop-bw')

describe.skipIf(!process.env.COFRE_INTEGRATION || !PHASE)(`interop com o bw CLI (${PHASE})`, () => {
	it('create: o app cria o item', async () => {
		if (PHASE !== 'create') return
		const s = await session()
		const body = await encryptNewCipher({
			type: 1, name: 'interop-bw', notes: 'criada pelo app', favorite: true, folderId: null,
			fields: [{ name: 'texto', value: 'v', hidden: false, type: 0, rawIndex: null }, { name: 'segredo', value: 's', hidden: true, type: 1, rawIndex: null }],
			login: { username: 'u@x.com', password: 'senha-do-app', totp: '', uris: ['https://a.com', 'https://b.com'] },
		} as never, s.key, s.userId)
		// Campos que o app não edita: reprompt e match de URI (3 = regex) devem sobreviver às edições dos dois clientes.
		const login = body.login as Json
		;(login.uris as Json[])[0].match = 3
		body.reprompt = 1
		const r = await s.call('POST', '/api/ciphers', body)
		expect(r.status, JSON.stringify(r.data).slice(0, 300)).toBe(200)
		writeFileSync(STATE, r.data.id as string)
	})

	it('after-bw: o app vê as edições do bw, preserva o resto e edita', async () => {
		if (PHASE !== 'after-bw') return
		const s = await session()
		const id = readFileSync(STATE, 'utf8').trim()
		const raw = ((await s.sync()).ciphers as Json[]).find((c) => c.id === id)!
		const dec = await decryptCipher(raw, s.key)
		expect(dec.unavailable).toBeUndefined()
		// Edições do bw visíveis para o app
		expect(dec.notes).toBe('editada pelo bw')
		expect(dec.login!.password).toBe('senha-do-bw')
		expect(dec.fields.map((f) => f.name)).toEqual(['texto', 'segredo', 'campo-do-bw'])
		// O que o app não edita sobreviveu à edição do bw
		expect(raw.reprompt).toBe(1)
		expect(((raw.login as Json).uris as Json[])[0].match).toBe(3)
		expect(dec.favorite).toBe(true)
		// Agora é a vez do app
		const d = draftFromCipher(dec)
		d.name = 'interop-bw (app)'
		d.notes = 'editada pelo app'
		const upd = await s.call('PUT', `/api/ciphers/${id}`, await encryptCipherUpdate(d, raw, s.key, s.userId, dec.login!.password, new Date().toISOString()))
		expect(upd.status, JSON.stringify(upd.data).slice(0, 300)).toBe(200)
	})

	it('cleanup: apaga o item', async () => {
		if (PHASE !== 'cleanup') return
		const s = await session()
		await s.call('DELETE', `/api/ciphers/${readFileSync(STATE, 'utf8').trim()}`)
	})
})
