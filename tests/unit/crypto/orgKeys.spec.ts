// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { constants, createCipheriv, createHmac, generateKeyPairSync, publicEncrypt, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parseRsaEncString, UnsupportedEncStringError } from '../../../src/crypto/encString'
import { decryptOrganizations, decryptOrgKey, importUserPrivateKey, wipeOrganizations } from '../../../src/crypto/orgKeys'
import { symKeyFromBytes } from '../../../src/crypto/symmetric'

const userKeyBytes = randomBytes(64)
const userKey = symKeyFromBytes(userKeyBytes)
function encType2(buf: Buffer, key: Buffer): string {
	const iv = randomBytes(16); const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(buf), c.final()])
	const mac = createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest()
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${mac.toString('base64')}`
}
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const encPrivate = encType2(pair.privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer, userKeyBytes)
const rsaEncrypt = (data: Buffer, hash: 'sha1' | 'sha256') => publicEncrypt({ key: pair.publicKey, oaepHash: hash, padding: constants.RSA_PKCS1_OAEP_PADDING }, data)

describe('chaves de organização (RSA-OAEP)', () => {
	it('decifra a chave da organização cifrada com SHA-1 (tipo 4) e com SHA-256 (tipo 3)', async () => {
		const keys = await importUserPrivateKey(encPrivate, userKey)
		const orgKey = randomBytes(64)
		for (const [type, hash] of [[4, 'sha1'], [3, 'sha256']] as const) {
			const got = await decryptOrgKey(`${type}.${rsaEncrypt(orgKey, hash).toString('base64')}`, keys)
			expect(Buffer.concat([got.enc, got.mac])).toEqual(orgKey)
		}
	})

	it('a chave privada importada não é exportável', async () => {
		const keys = await importUserPrivateKey(encPrivate, userKey)
		expect(keys.sha1.extractable).toBe(false)
		await expect(globalThis.crypto.subtle.exportKey('pkcs8', keys.sha1)).rejects.toThrow()
	})

	it('tipo errado para o hash não decifra (SHA-1 cifrado, tipo 3 declarado)', async () => {
		const keys = await importUserPrivateKey(encPrivate, userKey)
		await expect(decryptOrgKey(`3.${rsaEncrypt(randomBytes(64), 'sha1').toString('base64')}`, keys)).rejects.toThrow()
	})

	it('chave da organização que não tem 64 bytes é recusada', async () => {
		const keys = await importUserPrivateKey(encPrivate, userKey)
		await expect(decryptOrgKey(`4.${rsaEncrypt(randomBytes(32), 'sha1').toString('base64')}`, keys)).rejects.toThrow(/64 bytes/)
	})

	it('chave privada cifrada com a chave errada falha antes de importar', async () => {
		await expect(importUserPrivateKey(encPrivate, symKeyFromBytes(randomBytes(64)))).rejects.toThrow('MAC inválido')
	})

	it('parseRsaEncString recusa tipos AES, COSE e RSA com MAC (5 e 6)', () => {
		for (const s of ['2.aaaa|bbbb|cccc', '7.aaaa', '5.aaaa|bbbb', '6.aaaa|bbbb', 'sem-ponto', '9.aaaa']) {
			expect(() => parseRsaEncString(s), s).toThrow(UnsupportedEncStringError)
		}
	})

	it('decryptOrganizations: só as confirmadas e ativas; uma chave ruim não derruba as outras', async () => {
		const keys = await importUserPrivateKey(encPrivate, userKey)
		const k1 = randomBytes(64); const k2 = randomBytes(64)
		const enc = (k: Buffer) => `4.${rsaEncrypt(k, 'sha1').toString('base64')}`
		const orgs = await decryptOrganizations([
			{ id: 'o1', name: 'Equipe', key: enc(k1), enabled: true },
			{ id: 'o2', name: 'Pendente', key: null }, // convite não confirmado: sem chave
			{ id: 'o3', name: 'Desativada', key: enc(k2), enabled: false },
			{ id: 'o4', name: 'Quebrada', key: '4.AAAA' }, // não decifra
			{ Id: 'o5', Name: 'PascalCase', Key: enc(k2) },
		], keys)
		expect([...orgs.keys()].sort()).toEqual(['o1', 'o5'])
		expect(orgs.get('o1')!.name).toBe('Equipe')
		wipeOrganizations(orgs)
		expect(orgs.size).toBe(0)
	})
})
