// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Anexos contra o Vaultwarden REAL, com o código de criptografia do app.
//   CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=… CLOUDWARDEN_PASSWORD=… npx vitest run tests/integration/attachments.spec.ts
import { randomBytes } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { cipherKeyOf, decryptAttachmentFile, prepareAttachment } from '../../src/crypto/attachment'
import { decryptCipher, encryptNewCipher } from '../../src/crypto/cipher'
import { connect, type Json, type Session } from './helpers'

describe.skipIf(!process.env.CLOUDWARDEN_INTEGRATION)('anexos no Vaultwarden real', () => {
	let s: Session
	const created: string[] = []
	afterAll(async () => { for (const id of created) await s.call('DELETE', `/api/ciphers/${id}`) })

	const itemFromSync = async (id: string) => ((await s.sync()).ciphers as Json[]).find((c) => c.id === id)!

	it('anexar (2 etapas), listar, baixar, decifrar e remover — com arquivo binário de 700 KB', async () => {
		s = await connect(process.env.CLOUDWARDEN_BASE ?? 'http://localhost:8222', process.env.CLOUDWARDEN_EMAIL ?? '', process.env.CLOUDWARDEN_PASSWORD ?? '', 'anexos')
		const item = await s.call('POST', '/api/ciphers', await encryptNewCipher({ type: 2, name: 'interop-anexo', notes: '', favorite: false, folderId: null, fields: [] }, s.key, s.userId))
		expect(item.status, JSON.stringify(item.data).slice(0, 200)).toBe(200)
		const id = item.data.id as string; created.push(id)

		const raw0 = await itemFromSync(id)
		const cipherKey = await cipherKeyOf(raw0, s.key)
		const plain = randomBytes(700 * 1024)
		const prepared = await prepareAttachment(plain, 'dados-ção.bin', cipherKey)

		// 1) metadados
		const meta = await s.call('POST', `/api/ciphers/${id}/attachment/v2`, prepared.meta as unknown as Json)
		expect(meta.status, JSON.stringify(meta.data).slice(0, 300)).toBe(200)
		const attId = meta.data.attachmentId as string
		expect(attId).toMatch(/^[A-Za-z0-9]{8,64}$/) // o formato que a allowlist do proxy aceita

		// 2) arquivo cifrado em multipart (o proxy faz esta conversão a partir do corpo bruto)
		const form = new FormData(); form.append('data', new Blob([prepared.file as unknown as BlobPart]), 'attachment')
		const up = await fetch(`${s.base}/api/ciphers/${id}/attachment/${attId}`, { method: 'POST', headers: { Authorization: `Bearer ${s.token}`, 'Bitwarden-Client-Version': '2026.10.1' }, body: form })
		expect(up.status).toBe(200)

		// o servidor guarda só texto cifrado: nome e chave não aparecem em claro
		const raw = await itemFromSync(id)
		const atts = raw.attachments as Json[]
		expect(atts).toHaveLength(1)
		expect(JSON.stringify(atts)).not.toContain('dados-ção')

		// o app decifra nome e tamanho
		const dec = await decryptCipher(raw, s.key)
		expect(dec.attachments).toEqual([{ id: attId, name: 'dados-ção.bin', size: prepared.file.length, sizeName: expect.any(String) }])

		// download pelo mesmo caminho que o proxy usa: URL com token, depois o arquivo
		const info = await s.call('GET', `/api/ciphers/${id}/attachment/${attId}`)
		expect(info.status).toBe(200)
		const token = new URL(info.data.url as string).searchParams.get('token')
		expect(token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/) // JWT, como o proxy valida
		const file = await fetch(`${s.base}/attachments/${id}/${attId}?token=${token}`)
		expect(file.status).toBe(200)
		const encrypted = new Uint8Array(await file.arrayBuffer())
		expect(Buffer.from(encrypted).equals(Buffer.from(prepared.file))).toBe(true)
		expect(Buffer.from(await decryptAttachmentFile(atts[0], cipherKey, encrypted))).toEqual(plain)

		// remover
		expect((await s.call('DELETE', `/api/ciphers/${id}/attachment/${attId}`)).status).toBe(200)
		const after = await itemFromSync(id)
		expect((after.attachments as Json[] | null) ?? []).toHaveLength(0)
	})
})
