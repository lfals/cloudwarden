// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { argon2Sync, createHash } from 'node:crypto'
import { argon2Salt, masterKey, masterKeyArgon2, validateKdf } from '../../src/crypto/kdf'

describe('argon2id', () => {
	it('bate com o Argon2id nativo do Node (salt = SHA-256 do e-mail, MiB→KiB)', async () => {
		const email = '  Teste@Exemplo.com '; const pw = 'senha-é-ção'
		const k = { kdf: 1, kdfIterations: 2, kdfMemory: 16, kdfParallelism: 2 }
		const expected = argon2Sync('argon2id', { message: Buffer.from(pw), nonce: createHash('sha256').update('teste@exemplo.com').digest(), parallelism: 2, tagLength: 32, memory: 16 * 1024, passes: 2 })
		expect(Buffer.from(await masterKeyArgon2(pw, email, k))).toEqual(expected)
	})
	it('o salt tem 32 bytes binários', () => {
		expect(argon2Salt('A@b.c')).toHaveLength(32)
	})
	it('masterKey() escolhe o KDF da conta', async () => {
		const a = await masterKey('x', 'a@b.c', { kdf: 1, kdfIterations: 2, kdfMemory: 16, kdfParallelism: 1 })
		const b = await masterKey('x', 'a@b.c', { kdf: 0, kdfIterations: 100_000 })
		expect(a).toHaveLength(32); expect(b).toHaveLength(32); expect(Buffer.from(a)).not.toEqual(Buffer.from(b))
	})
})

describe('validateKdf (piso e teto)', () => {
	it('aceita os padrões do Bitwarden', () => {
		expect(() => validateKdf({ kdf: 0, kdfIterations: 600_000 })).not.toThrow()
		expect(() => validateKdf({ kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 4 })).not.toThrow()
		expect(() => validateKdf({ kdf: 1, kdfIterations: 4, kdfMemory: 1024, parallelism: 4, kdfParallelism: 4 } as never)).not.toThrow() // 1 GiB × 4 = 4096, no teto
	})
	it.each([
		['PBKDF2 fraco', { kdf: 0, kdfIterations: 1 }],
		['PBKDF2 abusivo', { kdf: 0, kdfIterations: 1e9 }],
		['Argon2 pouca memória', { kdf: 1, kdfIterations: 3, kdfMemory: 1, kdfParallelism: 4 }],
		['Argon2 memória abusiva', { kdf: 1, kdfIterations: 3, kdfMemory: 100_000, kdfParallelism: 4 }],
		['Argon2 sem memória', { kdf: 1, kdfIterations: 3, kdfMemory: null, kdfParallelism: 4 }],
		['Argon2 paralelismo abusivo', { kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 999 }],
		['KDF desconhecido', { kdf: 7, kdfIterations: 3 }],
		['iterações fracionadas', { kdf: 1, kdfIterations: 3.5, kdfMemory: 64, kdfParallelism: 4 }],
		['memória fracionada', { kdf: 1, kdfIterations: 3, kdfMemory: 16.5, kdfParallelism: 4 }],
		['PBKDF2 fracionado', { kdf: 0, kdfIterations: 600000.5 }],
		['valores como string', { kdf: 1, kdfIterations: '3', kdfMemory: '64', kdfParallelism: '4' }],
		['custo combinado 1 GiB × 20 passes', { kdf: 1, kdfIterations: 20, kdfMemory: 1024, kdfParallelism: 4 }],
	])('rejeita %s', (_n, k) => { expect(() => validateKdf(k as never)).toThrow() })
})
