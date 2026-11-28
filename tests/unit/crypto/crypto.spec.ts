// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { createHmac, pbkdf2Sync } from 'node:crypto'
import { hkdfExpand, masterKeyPbkdf2, masterPasswordHash, stretchMasterKey } from '../../../src/crypto/kdf'
import { parseEncString, serializeEncString, UnsupportedEncStringError } from '../../../src/crypto/encString'
import { decrypt, encrypt, symKeyFromBytes } from '../../../src/crypto/symmetric'

describe('kdf', () => {
	it('master key PBKDF2 normaliza o e-mail e bate com node:crypto', async () => {
		const mk = await masterKeyPbkdf2('senha', '  Teste@Exemplo.com ', 100_000)
		expect(Buffer.from(mk)).toEqual(pbkdf2Sync('senha', 'teste@exemplo.com', 100_000, 32, 'sha256'))
	})
	it('recusa iterações abaixo do piso', async () => {
		await expect(masterKeyPbkdf2('a', 'a@b.c', 1)).rejects.toThrow()
	})
	it('hash da senha = PBKDF2(mk, senha, 1)', async () => {
		const mk = new Uint8Array(32).fill(7)
		expect(await masterPasswordHash(mk, 'senha')).toBe(pbkdf2Sync(Buffer.from(mk), 'senha', 1, 32, 'sha256').toString('base64'))
	})
	it('HKDF-Expand puro (T1 = HMAC(prk, info|0x01)) e não o Extract+Expand', async () => {
		const prk = new Uint8Array(32).fill(1)
		const t1 = createHmac('sha256', prk).update(Buffer.concat([Buffer.from('enc'), Buffer.from([1])])).digest()
		expect(Buffer.from(await hkdfExpand(prk, 'enc', 32))).toEqual(t1)
		const s = await stretchMasterKey(prk)
		expect(s.enc.length).toBe(32); expect(s.mac).not.toEqual(s.enc)
	})
})

describe('encString', () => {
	it('ida e volta tipo 2', () => {
		const s = '2.AAECAwQFBgcICQoLDA0ODw==|AQID|BAUG'
		expect(serializeEncString(parseEncString(s))).toBe(s)
	})
	it('tipo 7 gera erro claro', () => {
		expect(() => parseEncString('7.abc')).toThrow(UnsupportedEncStringError)
	})
})

describe('symmetric', () => {
	const key = symKeyFromBytes(new Uint8Array(64).map((_, i) => i))
	it('cifra e decifra', async () => {
		const e = await encrypt(new TextEncoder().encode('olá'), key)
		expect(new TextDecoder().decode(await decrypt(e, key))).toBe('olá')
	})
	it('chave de usuário que não tem 64 bytes é recusada (servidor hostil ou conta incompatível)', () => {
		for (const n of [0, 16, 32, 63, 65, 128]) expect(() => symKeyFromBytes(new Uint8Array(n)), `${n} bytes`).toThrow(/64 bytes/)
	})
	it('MAC inválido falha antes de decifrar', async () => {
		const e = await encrypt(new Uint8Array([1, 2, 3]), key)
		e.mac![0] ^= 1
		await expect(decrypt(e, key)).rejects.toThrow('MAC inválido')
	})
})
