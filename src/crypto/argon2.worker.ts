// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Roda o Argon2id fora da thread principal para não congelar a interface (D3).
import { argon2idKey, type Argon2Params } from './argon2'

self.onmessage = (ev: MessageEvent<{ password: Uint8Array; salt: Uint8Array; params: Argon2Params }>) => {
	const { password, salt, params } = ev.data
	let key: Uint8Array | undefined
	let error: string | undefined
	try {
		key = argon2idKey(password, salt, params)
	} catch (e) {
		error = e instanceof Error ? e.message : 'argon2'
	}
	// Zera a senha ANTES de responder: depois do postMessage a thread principal pode encerrar o worker.
	password.fill(0)
	const w = self as unknown as Worker
	if (key) w.postMessage({ key }, [key.buffer])
	else w.postMessage({ error })
}
