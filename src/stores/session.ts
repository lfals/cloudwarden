// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { masterKeyPbkdf2, masterPasswordHash, normalizeEmail, stretchMasterKey } from '../crypto/kdf'
import { parseEncString } from '../crypto/encString'
import { decrypt, symKeyFromBytes } from '../crypto/symmetric'
import { pick } from '../api/endpoints'
import * as api from '../api/proxyTransport'

/** Tokens e chaves só em memória (D11). */
export const useSession = defineStore('session', () => {
	const unlocked = ref(false)
	const itemCount = ref(0)
	let accessToken = ''
	let userKey: ReturnType<typeof symKeyFromBytes> | null = null

	async function login(email: string, password: string): Promise<void> {
		const e = normalizeEmail(email)
		const pre = await api.prelogin(e)
		if (pre.kdf !== 0) throw new Error('Argon2id ainda não suportado (issue 8)')
		const mk = await masterKeyPbkdf2(password, e, pre.kdfIterations)
		const res = await api.token(e, await masterPasswordHash(mk, password))

		const key = pick<string>(res, 'Key')
		const priv = pick<string>(res, 'PrivateKey')
		if (!key) throw new Error('Resposta sem chave de usuário')
		// V2 (tipo 7) recusado já aqui, antes de qualquer decifragem (D5).
		for (const s of [key, priv]) if (typeof s === 'string') parseEncString(s)

		const stretched = await stretchMasterKey(mk)
		const raw = await decrypt(parseEncString(key), stretched)
		userKey = symKeyFromBytes(raw) // rejeita ≠ 64 B (D26)
		accessToken = String(pick(res, 'access_token'))

		const data = await api.sync(accessToken)
		itemCount.value = (pick<unknown[]>(data, 'ciphers') ?? []).length
		unlocked.value = true
	}

	function lock(): void {
		accessToken = ''
		userKey = null
		unlocked.value = false
		itemCount.value = 0
	}

	return { unlocked, itemCount, login, lock, hasKey: () => userKey !== null }
})
