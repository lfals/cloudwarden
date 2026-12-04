// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { cipherKeyOf, decryptAttachmentFile, parseEncBuffer, prepareAttachment, serializeEncBuffer } from '../../../src/crypto/attachment'
import { parseEncString, serializeEncString } from '../../../src/crypto/encString'
import { decrypt, encrypt, symKeyFromBytes } from '../../../src/crypto/symmetric'

const userKey = symKeyFromBytes(new Uint8Array(64).map((_, i) => (i * 11) % 256))
const enc = async (b: Uint8Array, k = userKey) => serializeEncString(await encrypt(b, k))
const text = (s: string) => new TextEncoder().encode(s)

describe('anexos: criptografia', () => {
	it('ida e volta: o arquivo cifrado não contém o conteúdo, e o servidor recebe chave e nome cifrados', async () => {
		const plain = text('conteúdo secreto ção ü')
		const p = await prepareAttachment(plain, 'senha.txt', userKey)
		expect(Buffer.from(p.file).includes(Buffer.from('secreto'))).toBe(false)
		expect(p.meta.fileSize).toBe(p.file.length)
		expect(p.meta.adminRequest).toBe(false)
		expect(JSON.stringify(p.meta)).not.toContain('senha.txt')
		// O nome vem cifrado com a chave do item; a chave do anexo também.
		expect(new TextDecoder().decode(await decrypt(parseEncString(p.meta.fileName), userKey))).toBe('senha.txt')
		const back = await decryptAttachmentFile({ key: p.meta.key }, userKey, p.file)
		expect(new TextDecoder().decode(back)).toBe('conteúdo secreto ção ü')
	})

	it('cada anexo usa uma chave nova (dois envios do mesmo arquivo não se repetem)', async () => {
		const a = await prepareAttachment(text('igual'), 'x', userKey)
		const b = await prepareAttachment(text('igual'), 'x', userKey)
		expect(a.meta.key).not.toBe(b.meta.key); expect(Buffer.from(a.file).equals(Buffer.from(b.file))).toBe(false)
	})

	it('arquivo vazio e arquivo grande (1 MiB) funcionam', async () => {
		for (const n of [0, 1024 * 1024]) {
			const plain = randomBytes(n)
			const p = await prepareAttachment(plain, 'f', userKey)
			expect(Buffer.from(await decryptAttachmentFile({ key: p.meta.key }, userKey, p.file))).toEqual(plain)
		}
	})

	it('adulteração é detectada: byte do arquivo, MAC, chave errada e chave do anexo errada', async () => {
		const p = await prepareAttachment(text('dados'), 'f', userKey)
		const tampered = p.file.slice(); tampered[tampered.length - 1] ^= 1
		await expect(decryptAttachmentFile({ key: p.meta.key }, userKey, tampered)).rejects.toThrow('Invalid MAC')
		const badMac = p.file.slice(); badMac[20] ^= 1
		await expect(decryptAttachmentFile({ key: p.meta.key }, userKey, badMac)).rejects.toThrow('Invalid MAC')
		await expect(decryptAttachmentFile({ key: p.meta.key }, symKeyFromBytes(randomBytes(64)), p.file)).rejects.toThrow('Invalid MAC')
		const other = await prepareAttachment(text('outro'), 'f', userKey)
		await expect(decryptAttachmentFile({ key: other.meta.key }, userKey, p.file)).rejects.toThrow('Invalid MAC')
	})

	it('anexo antigo, sem chave própria, usa a chave do item', async () => {
		const plain = text('legado')
		const file = serializeEncBuffer(await encrypt(plain, userKey))
		expect(new TextDecoder().decode(await decryptAttachmentFile({ key: null }, userKey, file))).toBe('legado')
		expect(new TextDecoder().decode(await decryptAttachmentFile({}, userKey, file))).toBe('legado')
	})

	it('parseEncBuffer recusa arquivo curto e tipos que não são AES-CBC+HMAC (2)', () => {
		expect(() => parseEncBuffer(new Uint8Array(10))).toThrow(/too short/)
		const valid = new Uint8Array(1 + 16 + 32 + 16)
		for (const t of [0, 1, 7, 255]) { valid[0] = t; expect(() => parseEncBuffer(valid), `tipo ${t}`).toThrow(/is not supported/) }
		valid[0] = 2
		expect(parseEncBuffer(valid).type).toBe(2)
	})

	it('é compatível com um anexo cifrado por uma implementação independente (node:crypto)', async () => {
		const attRaw = randomBytes(64)
		const iv = randomBytes(16)
		const c = createCipheriv('aes-256-cbc', attRaw.subarray(0, 32), iv)
		const ct = Buffer.concat([c.update(Buffer.from('arquivo do cliente oficial')), c.final()])
		const mac = createHmac('sha256', attRaw.subarray(32)).update(Buffer.concat([iv, ct])).digest()
		const file = Buffer.concat([Buffer.from([2]), iv, mac, ct])
		const out = await decryptAttachmentFile({ key: await enc(attRaw) }, userKey, new Uint8Array(file))
		expect(new TextDecoder().decode(out)).toBe('arquivo do cliente oficial')
	})
})

describe('cipherKeyOf', () => {
	const orgKey = symKeyFromBytes(randomBytes(64))
	const orgs = new Map([['o', { id: 'o', name: 'Equipe', key: orgKey }]])
	it('item pessoal: a chave do usuário; com chave própria do item: a chave do item', async () => {
		expect(await cipherKeyOf({ id: 'a' }, userKey)).toBe(userKey)
		const raw = randomBytes(64)
		const k = await cipherKeyOf({ id: 'a', key: await enc(raw) }, userKey)
		expect(Buffer.concat([k.enc, k.mac])).toEqual(raw)
	})
	it('item de organização: a chave da organização (e a chave do item vem cifrada com ela)', async () => {
		expect(await cipherKeyOf({ organizationId: 'o' }, userKey, orgs)).toBe(orgKey)
		const raw = randomBytes(64)
		const k = await cipherKeyOf({ organizationId: 'o', key: await enc(raw, orgKey) }, userKey, orgs)
		expect(Buffer.concat([k.enc, k.mac])).toEqual(raw)
	})
	it('organização sem chave disponível falha, em vez de usar a chave do usuário', async () => {
		await expect(cipherKeyOf({ organizationId: 'x' }, userKey, orgs)).rejects.toThrow(/organization/i)
		await expect(cipherKeyOf({ organizationId: 'o' }, userKey)).rejects.toThrow(/organization/i)
	})
})
