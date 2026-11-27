// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Roda o Argon2id fora da thread principal para não congelar a interface (D3).
import { argon2idKey, type Argon2Params } from './argon2'

self.onmessage = (ev: MessageEvent<{ password: Uint8Array; salt: Uint8Array; params: Argon2Params }>) => {
	const { password, salt, params } = ev.data
	try {
		const key = argon2idKey(password, salt, params)
		;(self as unknown as Worker).postMessage({ key }, [key.buffer])
	} catch (e) {
		;(self as unknown as Worker).postMessage({ error: e instanceof Error ? e.message : 'argon2' })
	} finally {
		password.fill(0)
	}
}
