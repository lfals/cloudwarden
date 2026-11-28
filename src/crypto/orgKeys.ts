// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { pick } from '../api/endpoints'
import { parseEncString, parseRsaEncString } from './encString'
import { decrypt, symKeyFromBytes, type SymKey } from './symmetric'

const subtle = () => globalThis.crypto.subtle
const bs = (b: Uint8Array): BufferSource => b as unknown as BufferSource

/** Chave privada RSA do usuário, não exportável, para os dois hashes de OAEP usados pelos clientes (SHA-1 e SHA-256). */
export interface UserRsaKeys { sha1: CryptoKey; sha256: CryptoKey }

/** Organização cuja chave foi decifrada: o que é preciso para ler os itens e coleções dela. */
export interface OrgContext { id: string; name: string; key: SymKey }

/**
 * Decifra a chave privada do usuário (PKCS#8, cifrada com a chave do usuário) e a importa como CryptoKey NÃO
 * exportável. Os bytes em claro são zerados logo depois da importação.
 */
export async function importUserPrivateKey(encPrivateKey: string, userKey: SymKey): Promise<UserRsaKeys> {
	const der = await decrypt(parseEncString(encPrivateKey), userKey)
	try {
		const imp = (hash: 'SHA-1' | 'SHA-256') => subtle().importKey('pkcs8', bs(der), { name: 'RSA-OAEP', hash }, false, ['decrypt'])
		return { sha1: await imp('SHA-1'), sha256: await imp('SHA-256') }
	} finally {
		der.fill(0)
	}
}

/** Decifra a chave simétrica (64 bytes) de uma organização, cifrada com a chave pública do usuário. */
export async function decryptOrgKey(encKey: string, keys: UserRsaKeys): Promise<SymKey> {
	const rsa = parseRsaEncString(encKey)
	const raw = new Uint8Array(await subtle().decrypt({ name: 'RSA-OAEP' }, rsa.type === 3 ? keys.sha256 : keys.sha1, bs(rsa.data)))
	try {
		return symKeyFromBytes(raw) // recusa tamanho diferente de 64 bytes
	} finally {
		raw.fill(0)
	}
}

/**
 * Chaves das organizações do `/api/sync`. Só entram as que o usuário já confirmou (têm `key`) e estão ativas;
 * uma chave que não decifra deixa a organização de fora (os itens dela ficam "indisponíveis", sem derrubar o login).
 */
export async function decryptOrganizations(rawOrgs: Record<string, unknown>[], keys: UserRsaKeys): Promise<Map<string, OrgContext>> {
	const out = new Map<string, OrgContext>()
	for (const o of rawOrgs) {
		const id = pick<string>(o, 'id')
		const encKey = pick<string>(o, 'key')
		if (typeof id !== 'string' || typeof encKey !== 'string' || !encKey || pick(o, 'enabled') === false) continue
		try {
			out.set(id, { id, name: String(pick(o, 'name') ?? ''), key: await decryptOrgKey(encKey, keys) })
		} catch { /* chave que não decifra: organização indisponível */ }
	}
	return out
}

/** Zera as chaves das organizações (ao bloquear o cofre). */
export function wipeOrganizations(orgs: Map<string, OrgContext>): void {
	for (const o of orgs.values()) { o.key.enc.fill(0); o.key.mac.fill(0) }
	orgs.clear()
}
