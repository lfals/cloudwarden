// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { decryptCipher } from '../../../src/crypto/cipher'
import { serializeEncString } from '../../../src/crypto/encString'
import { encrypt, symKeyFromBytes } from '../../../src/crypto/symmetric'

const userKey = symKeyFromBytes(new Uint8Array(64).map((_, i) => (i * 7) % 256))
const enc = async (v: string, k = userKey) => serializeEncString(await encrypt(new TextEncoder().encode(v), k))

describe('decryptCipher', () => {
	it('login simples', async () => {
		const c = await decryptCipher({ id: 'a', type: 1, name: await enc('GitHub'), favorite: true, login: { username: await enc('octo'), password: await enc('pw'), totp: await enc('JBSW'), uris: [{ uri: await enc('https://github.com') }] } }, userKey)
		expect(c).toMatchObject({ name: 'GitHub', favorite: true, login: { username: 'octo', password: 'pw', totp: 'JBSW', uris: ['https://github.com'] } })
	})
	it('aceita chaves PascalCase e campos nulos', async () => {
		const c = await decryptCipher({ Id: 'b', Type: 2, Name: await enc('Nota'), Notes: await enc('ção'), SecureNote: { type: 0 } }, userKey)
		expect(c.name).toBe('Nota'); expect(c.notes).toBe('ção')
	})
	it('usa a chave do item (cipher.key)', async () => {
		const itemRaw = new Uint8Array(64).map((_, i) => 255 - i)
		const itemKey = symKeyFromBytes(itemRaw)
		const c = await decryptCipher({ id: 'c', type: 1, key: serializeEncString(await encrypt(itemRaw, userKey)), name: await enc('Com chave', itemKey), login: { username: await enc('u', itemKey), password: await enc('p', itemKey) } }, userKey)
		expect(c.name).toBe('Com chave'); expect(c.login?.password).toBe('p')
	})
	it('cartão, identidade e campos customizados', async () => {
		const card = await decryptCipher({ id: 'd', type: 3, name: await enc('Cartão'), card: { number: await enc('4111'), code: await enc('123') } }, userKey)
		expect(card.card?.number).toBe('4111')
		const idt = await decryptCipher({ id: 'e', type: 4, name: await enc('Eu'), identity: { firstName: await enc('Luis') }, fields: [{ type: 1, name: await enc('pin'), value: await enc('9') }] }, userKey)
		expect(idt.identity?.firstName).toBe('Luis'); expect(idt.fields[0]).toEqual({ name: 'pin', value: '9', hidden: true, type: 1, rawIndex: 0 })
	})
	it('organização, tipo desconhecido e tipo 7 ficam indisponíveis sem quebrar', async () => {
		expect((await decryptCipher({ id: 'f', type: 1, organizationId: 'o', name: 'x' }, userKey)).unavailable).toMatch(/organiza/i)
		expect((await decryptCipher({ id: 'g', type: 5, name: 'x' }, userKey)).unavailable).toMatch(/não suportado/)
		expect((await decryptCipher({ id: 'h', type: 1, name: '7.abc' }, userKey)).unavailable).toMatch(/V2|tipo 7/)
	})
	it('MAC inválido vira indisponível', async () => {
		const bad = (await enc('x')).replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'))
		expect((await decryptCipher({ id: 'i', type: 1, name: bad }, userKey)).unavailable).toBeDefined()
	})
})
