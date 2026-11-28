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
		for (const type of [0, 6, 7, 8, 99]) expect((await decryptCipher({ id: 'g', type, name: 'x' }, userKey)).unavailable, `tipo ${type}`).toMatch(/não suportado/)
		expect((await decryptCipher({ id: 'h', type: 1, name: '7.abc' }, userKey)).unavailable).toMatch(/V2|tipo 7/)
	})
	describe('itens de organização', () => {
		const orgKeyRaw = new Uint8Array(64).map((_, i) => (i * 13 + 5) % 256)
		const orgKey = symKeyFromBytes(orgKeyRaw)
		const orgs = new Map([['org-1', { id: 'org-1', name: 'Equipe', key: orgKey }]])
		const orgItem = async (over: Record<string, unknown> = {}) => ({ id: 'o', type: 1, organizationId: 'org-1', collectionIds: ['col-1', 'col-2'], name: await enc('Servidor', orgKey), login: { username: await enc('deploy', orgKey), password: await enc('senha-org', orgKey), totp: null, uris: [] }, ...over })

		it('decifra com a chave da organização, marca somente leitura e guarda organização e coleções', async () => {
			const c = await decryptCipher(await orgItem(), userKey, orgs)
			expect(c).toMatchObject({ name: 'Servidor', organizationId: 'org-1', organizationName: 'Equipe', collectionIds: ['col-1', 'col-2'], readOnly: true, login: { username: 'deploy', password: 'senha-org' } })
			expect(c.unavailable).toBeUndefined()
		})
		it('a chave do usuário NÃO decifra um item de organização (sem o contexto, fica indisponível)', async () => {
			const c = await decryptCipher(await orgItem(), userKey)
			expect(c.unavailable).toMatch(/chave da organização/i); expect(c.name).toBe('(indisponível)'); expect(c.readOnly).toBeUndefined()
			expect((await decryptCipher(await orgItem({ organizationId: 'outra-org' }), userKey, orgs)).unavailable).toMatch(/chave da organização/i)
		})
		it('chave própria do item (cipher.key) vem cifrada com a chave da organização', async () => {
			const itemRaw = new Uint8Array(64).map((_, i) => 200 - i)
			const itemKey = symKeyFromBytes(itemRaw)
			const c = await decryptCipher(await orgItem({ key: serializeEncString(await encrypt(itemRaw, orgKey)), name: await enc('Com chave de item', itemKey), login: { username: await enc('u', itemKey), password: await enc('p', itemKey), uris: [] } }), userKey, orgs)
			expect(c.name).toBe('Com chave de item'); expect(c.login?.password).toBe('p')
		})
		it('item pessoal continua usando a chave do usuário, mesmo havendo organizações', async () => {
			const c = await decryptCipher({ id: 'p', type: 2, name: await enc('Minha nota'), secureNote: { type: 0 } }, userKey, orgs)
			expect(c.name).toBe('Minha nota'); expect(c.readOnly).toBeUndefined(); expect(c.organizationId).toBeUndefined()
		})
		it('item de organização cifrado com a chave errada vira indisponível, sem lançar', async () => {
			const c = await decryptCipher(await orgItem({ name: await enc('x', userKey) }), userKey, orgs)
			expect(c.unavailable).toBeDefined()
		})
	})
	describe('chave SSH (tipo 5)', () => {
		const ssh = async (over: Record<string, unknown> = {}, k = userKey) => ({ id: 's', type: 5, name: await enc('Servidor git', k), notes: await enc('deploy key', k), sshKey: { privateKey: await enc('-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----', k), publicKey: await enc('ssh-ed25519 AAAAC3Nz…', k), keyFingerprint: await enc('SHA256:abc', k) }, ...over })

		it('decifra a chave privada, a pública e a impressão digital e marca como somente leitura', async () => {
			const c = await decryptCipher(await ssh(), userKey)
			expect(c.unavailable).toBeUndefined()
			expect(c).toMatchObject({ type: 5, name: 'Servidor git', notes: 'deploy key', readOnly: true, readOnlyReason: 'type' })
			expect(c.sshKey).toEqual({ privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----', publicKey: 'ssh-ed25519 AAAAC3Nz…', keyFingerprint: 'SHA256:abc' })
		})
		it('aceita PascalCase e campos ausentes (vira texto vazio, sem quebrar)', async () => {
			const c = await decryptCipher({ Id: 's', Type: 5, Name: await enc('Sem chave'), SshKey: { PublicKey: await enc('ssh-ed25519 X') } }, userKey)
			expect(c.unavailable).toBeUndefined(); expect(c.sshKey).toEqual({ privateKey: '', publicKey: 'ssh-ed25519 X', keyFingerprint: '' })
		})
		it('usa a chave própria do item (cipher.key) como os outros tipos', async () => {
			const itemRaw = new Uint8Array(64).map((_, i) => 100 + i); const itemKey = symKeyFromBytes(itemRaw)
			const c = await decryptCipher(await ssh({ key: serializeEncString(await encrypt(itemRaw, userKey)), name: await enc('Com chave', itemKey), notes: null, sshKey: { privateKey: await enc('PRIV', itemKey), publicKey: await enc('PUB', itemKey), keyFingerprint: await enc('FP', itemKey) } }), userKey)
			expect(c.name).toBe('Com chave'); expect(c.sshKey?.privateKey).toBe('PRIV')
		})
		it('chave SSH de organização continua marcada como item de organização', async () => {
			const orgKey = symKeyFromBytes(new Uint8Array(64).map((_, i) => (i * 3) % 256))
			const orgs = new Map([['org-1', { id: 'org-1', name: 'Equipe', key: orgKey }]])
			const c = await decryptCipher(await ssh({ organizationId: 'org-1', name: await enc('Org SSH', orgKey), notes: null, sshKey: { privateKey: await enc('P', orgKey), publicKey: await enc('U', orgKey), keyFingerprint: await enc('F', orgKey) } }), userKey, orgs)
			expect(c).toMatchObject({ readOnly: true, readOnlyReason: 'organization', organizationName: 'Equipe' })
		})
		it('cifrada com a chave errada vira indisponível, sem lançar', async () => {
			const bad = await decryptCipher(await ssh({}, symKeyFromBytes(new Uint8Array(64).fill(7))), userKey)
			expect(bad.unavailable).toBeDefined()
		})
	})
	it('MAC inválido vira indisponível', async () => {
		const bad = (await enc('x')).replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'))
		expect((await decryptCipher({ id: 'i', type: 1, name: bad }, userKey)).unavailable).toBeDefined()
	})
})
