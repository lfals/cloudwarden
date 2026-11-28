// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Login e chamadas à API REAL do Vaultwarden, usadas pelos testes de integração e de restauração.
import { argon2Sync, createHash, pbkdf2Sync, randomUUID } from 'node:crypto'
import { parseEncString, serializeEncString } from '../../src/crypto/encString'
import { hkdfExpand } from '../../src/crypto/kdf'
import { decrypt, encrypt, symKeyFromBytes, type SymKey } from '../../src/crypto/symmetric'

export type Json = Record<string, unknown>

const HEADERS = { 'Bitwarden-Client-Version': '2026.10.1', 'Bitwarden-Client-Name': 'web', 'Device-Type': '14' }

export interface Session {
	base: string
	token: string
	refreshToken: string
	/** Chave privada RSA do usuário, cifrada (EncString) como veio no login. */
	privateKey: string
	userId: string
	key: SymKey
	call: (method: string, path: string, body?: Json) => Promise<{ status: number; data: Json }>
	sync: () => Promise<Json>
	enc: (value: string) => Promise<string>
}

/** Faz prelogin, deriva a master key (PBKDF2 ou Argon2id), obtém o token e decifra a chave do usuário. */
export async function connect(base: string, emailRaw: string, password: string, deviceName = 'interop'): Promise<Session> {
	const email = emailRaw.trim().toLowerCase()
	if (!email || !password) throw new Error('defina CLOUDWARDEN_EMAIL e CLOUDWARDEN_PASSWORD')
	const pre = await (await fetch(`${base}/identity/accounts/prelogin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })).json() as Json
	const mk = pre.kdf === 1
		? argon2Sync('argon2id', { message: Buffer.from(password), nonce: createHash('sha256').update(email).digest(), parallelism: pre.kdfParallelism as number, tagLength: 32, memory: (pre.kdfMemory as number) * 1024, passes: pre.kdfIterations as number })
		: pbkdf2Sync(password, email, pre.kdfIterations as number, 32, 'sha256')
	const hash = pbkdf2Sync(mk, password, 1, 32, 'sha256').toString('base64')
	const r = await fetch(`${base}/identity/connect/token`, {
		method: 'POST',
		headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': Buffer.from(email).toString('base64url') },
		body: new URLSearchParams({ grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'web', deviceType: '14', deviceIdentifier: randomUUID(), deviceName }),
	})
	const tok = await r.json() as Json
	if (r.status !== 200) throw new Error(`login falhou (${r.status}): ${JSON.stringify(tok).slice(0, 200)}`)
	const token = tok.access_token as string
	const refreshToken = tok.refresh_token as string
	const privateKey = String(tok.PrivateKey ?? tok.privateKey ?? '')
	const stretched = { enc: await hkdfExpand(new Uint8Array(mk), 'enc', 32), mac: await hkdfExpand(new Uint8Array(mk), 'mac', 32) }
	const key = symKeyFromBytes(await decrypt(parseEncString((tok.Key ?? tok.key) as string), stretched))

	const call: Session['call'] = async (method, path, body) => {
		const res = await fetch(`${base}${path}`, { method, headers: { ...HEADERS, Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
		const text = await res.text()
		let data: unknown = text
		try { data = JSON.parse(text) } catch { /* corpo vazio */ }
		return { status: res.status, data: data as Json }
	}
	const sync = async () => (await call('GET', '/api/sync?excludeDomains=true')).data
	const userId = ((await sync()).profile as Json).id as string
	const enc = async (value: string) => serializeEncString(await encrypt(new TextEncoder().encode(value), key))
	return { base, token, refreshToken, privateKey, userId, key, call, sync, enc }
}
