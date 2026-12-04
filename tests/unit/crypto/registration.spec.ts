// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { registrationKeys, validMasterPassword, verificationToken } from '../../../src/crypto/registration'
import { masterKey, masterPasswordHash, stretchMasterKey } from '../../../src/crypto/kdf'
import { parseEncString } from '../../../src/crypto/encString'
import { decrypt, symKeyFromBytes } from '../../../src/crypto/symmetric'
import { importUserPrivateKey } from '../../../src/crypto/orgKeys'

describe('first-use registration', () => {
	const email = 'managed@example.test'
	const password = 'five-random-test-words-only'
	const link = 'https://vault.example.test/#/finish-signup/?email=managed%40example.test&token=aaa.bbb.ccc&fromEmail=true'
	it('extracts only the verification token for the fixed account', () => {
		expect(verificationToken(link, email)).toBe('aaa.bbb.ccc')
		expect(verificationToken(link, 'other@example.test')).toBeNull()
		expect(verificationToken('https://vault.example.test/?token=aaa.bbb.ccc', email)).toBeNull()
		expect(verificationToken(link.replace('aaa.bbb.ccc', 'abc'), email)).toBeNull()
		expect(verificationToken(link.replace('https:', 'javascript:'), email)).toBeNull()
	})
	it('requires a long master password', () => {
		expect(validMasterPassword('123456789012345')).toBe(false)
		expect(validMasterPassword(password)).toBe(true)
		expect(validMasterPassword('x'.repeat(1025))).toBe(false)
	})
	it('generates compatible encrypted symmetric and RSA keys without plaintext credentials', async () => {
		const result = await registrationKeys(email, password)
		expect(Object.keys(result).sort()).toEqual(['hash', 'key', 'privateKey', 'publicKey'])
		const mk = await masterKey(password, email, { kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 4 })
		expect(result.hash).toBe(await masterPasswordHash(mk, password))
		const raw = await decrypt(parseEncString(result.key), await stretchMasterKey(mk))
		expect(raw).toHaveLength(64)
		const rsa = await importUserPrivateKey(result.privateKey, symKeyFromBytes(raw))
		expect(rsa.sha256.type).toBe('private')
		expect(rsa.sha256.extractable).toBe(false)
		const publicKey = await crypto.subtle.importKey('spki', Uint8Array.from(atob(result.publicKey), c => c.charCodeAt(0)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
		const message = new Uint8Array([1, 2, 3])
		const ciphertext = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, message)
		expect(new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, rsa.sha256, ciphertext))).toEqual(message)
		raw.fill(0)
		mk.fill(0)
	}, 30_000)
})
