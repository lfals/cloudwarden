// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Issue 22: alterna edições entre o app (este código) e o cliente oficial `bw` CLI. Fases, dirigidas por
// scripts/interop-bw.sh via CLOUDWARDEN_PHASE e CLOUDWARDEN_STATE_FILE:
//   create     o app cria um item com campos que ele não edita (reprompt, match de URI, campo booleano)
//   after-bw   o `bw` editou; o app confere as edições do bw e os campos preservados, e então edita
//   cleanup    apaga o item
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cipherKeyOf, decryptAttachmentFile, prepareAttachment } from '../../src/crypto/attachment'
import { decryptCipher, draftFromCipher, encryptCipherUpdate, encryptNewCipher } from '../../src/crypto/cipher'
import { connect, type Json } from './helpers'

const PHASE = process.env.CLOUDWARDEN_PHASE
const STATE = process.env.CLOUDWARDEN_STATE_FILE ?? ''
const session = () => connect(process.env.CLOUDWARDEN_BASE ?? 'http://localhost:8222', process.env.CLOUDWARDEN_EMAIL ?? '', process.env.CLOUDWARDEN_PASSWORD ?? '', 'interop-bw')

describe.skipIf(!process.env.CLOUDWARDEN_INTEGRATION || !PHASE)(`interop com o bw CLI (${PHASE})`, () => {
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
		const id = r.data.id as string
		writeFileSync(STATE, id)
		// O app também anexa um arquivo (cifrado com a chave do item) que o bw precisa conseguir baixar e abrir.
		const raw = ((await s.sync()).ciphers as Json[]).find((c) => c.id === id)!
		const prepared = await prepareAttachment(new TextEncoder().encode('anexo criado pelo app'), 'app-anexo.txt', await cipherKeyOf(raw, s.key))
		const meta = await s.call('POST', `/api/ciphers/${id}/attachment/v2`, prepared.meta as unknown as Json)
		expect(meta.status, JSON.stringify(meta.data).slice(0, 200)).toBe(200)
		const form = new FormData(); form.append('data', new Blob([prepared.file as unknown as BlobPart]), 'attachment')
		const up = await fetch(`${s.base}/api/ciphers/${id}/attachment/${meta.data.attachmentId as string}`, { method: 'POST', headers: { Authorization: `Bearer ${s.token}` }, body: form })
		expect(up.status).toBe(200)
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
		// Anexos: o do app continua lá e o que o bw enviou se abre com o código do app.
		expect(dec.attachments!.map((a) => a.name).sort()).toEqual(['app-anexo.txt', 'bw-anexo.txt'])
		const cipherKey = await cipherKeyOf(raw, s.key)
		const bwAttachment = (raw.attachments as Json[]).find((a) => a.id === dec.attachments!.find((x) => x.name === 'bw-anexo.txt')!.id)!
		const info = await s.call('GET', `/api/ciphers/${id}/attachment/${bwAttachment.id as string}`)
		const token = new URL(info.data.url as string).searchParams.get('token')
		const file = new Uint8Array(await (await fetch(`${s.base}/attachments/${id}/${bwAttachment.id as string}?token=${token}`)).arrayBuffer())
		expect(new TextDecoder().decode(await decryptAttachmentFile(bwAttachment, cipherKey, file))).toBe('anexo criado pelo bw')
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
