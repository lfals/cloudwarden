// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { masterKeyPbkdf2, masterPasswordHash, normalizeEmail, stretchMasterKey } from '../crypto/kdf'
import { parseEncString } from '../crypto/encString'
import { decrypt, symKeyFromBytes } from '../crypto/symmetric'
import { pick } from '../api/endpoints'
import * as api from '../api/proxyTransport'
import { decryptCipher, decryptFolderName } from '../crypto/cipher'
import { useVault } from './vault'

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

		// Material de chave temporário: zerado SEMPRE (sucesso ou falha) no finally.
		let mk: Uint8Array | undefined
		let stretched: { enc: Uint8Array; mac: Uint8Array } | undefined
		let raw: Uint8Array | undefined
		let uk: ReturnType<typeof symKeyFromBytes> | undefined
		let published = false
		try {
			mk = await masterKeyPbkdf2(password, e, pre.kdfIterations)
			const res = await api.token(e, await masterPasswordHash(mk, password))

			const key = pick<string>(res, 'Key')
			const priv = pick<string>(res, 'PrivateKey')
			if (!key) throw new Error('Resposta sem chave de usuário')
			// V2 (tipo 7) recusado já aqui, antes de qualquer decifragem (D5).
			for (const s of [key, priv]) if (typeof s === 'string') parseEncString(s)

			stretched = await stretchMasterKey(mk)
			raw = await decrypt(parseEncString(key), stretched)
			uk = symKeyFromBytes(raw) // rejeita ≠ 64 B (D26)
			const key2 = uk
			const token = String(pick(res, 'access_token'))

			const data = await api.sync(token)
			const raws = (pick<Record<string, unknown>[]>(data, 'ciphers') ?? []).filter((c) => !pick(c, 'deletedDate'))
			const items = await Promise.all(raws.map((c) => decryptCipher(c, key2)))
			const folders = await Promise.all((pick<Record<string, unknown>[]>(data, 'folders') ?? []).map((f) => decryptFolderName(f, key2)))

			// Só publica chave/token na store depois que TUDO deu certo.
			userKey = uk
			published = true
			accessToken = token
			useVault().load(items, folders)
			itemCount.value = items.length
			unlocked.value = true
		} catch (err) {
			lock() // falha no meio: não deixa chave, token nem itens para trás
			if (!published) { uk?.enc.fill(0); uk?.mac.fill(0) } // a cópia local nunca chegou à store
			throw err
		} finally {
			mk?.fill(0)
			stretched?.enc.fill(0); stretched?.mac.fill(0)
			raw?.fill(0)
		}
	}

	function lock(): void {
		accessToken = ''
		userKey?.enc.fill(0)
		userKey?.mac.fill(0)
		userKey = null
		unlocked.value = false
		itemCount.value = 0
		useVault().clear()
	}

	return { unlocked, itemCount, login, lock, hasKey: () => userKey !== null }
})
