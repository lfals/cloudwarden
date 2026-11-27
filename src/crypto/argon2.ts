// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { argon2id } from '@noble/hashes/argon2.js'

export interface Argon2Params {
	/** Iterações (passes), o `kdfIterations` do servidor. */
	t: number
	/** Memória em KiB (o servidor manda em MiB: converter com ×1024). */
	m: number
	/** Paralelismo. */
	p: number
}

/** Argon2id v0x13, 32 bytes. Função pura e síncrona: roda dentro do Web Worker. */
export function argon2idKey(password: Uint8Array, salt: Uint8Array, { t, m, p }: Argon2Params): Uint8Array {
	return argon2id(password, salt, { t, m, p, dkLen: 32, version: 0x13 })
}
