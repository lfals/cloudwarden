// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Ativa o 2FA por app autenticador (TOTP) numa conta de DEV e imprime o segredo para gerar códigos.
// Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' node scripts/dev-enable-2fa.mjs [http://localhost:8222]
// Só para dev. O segredo impresso é descartável.
import crypto, { argon2Sync } from 'node:crypto'

const base = process.argv[2] ?? 'http://localhost:8222'
const email = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.CLOUDWARDEN_PASSWORD ?? ''
if (!email || !pw) { console.error('Defina CLOUDWARDEN_EMAIL e CLOUDWARDEN_PASSWORD'); process.exit(1) }

const H = { 'Bitwarden-Client-Version': '2026.10.1', 'Bitwarden-Client-Name': 'web', 'Device-Type': '14' }
const call = async (u, o) => { const r = await fetch(u, o); const t = await r.text(); let j; try { j = JSON.parse(t) } catch { j = t } return { ok: r.ok, status: r.status, data: j } }
const pick = (o, n) => o && o[Object.keys(o).find((k) => k.toLowerCase() === n.toLowerCase())]

const pre = (await call(`${base}/identity/accounts/prelogin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })).data
const mk = pre.kdf === 1
	? argon2Sync('argon2id', { message: Buffer.from(pw), nonce: crypto.createHash('sha256').update(email).digest(), parallelism: pre.kdfParallelism, tagLength: 32, memory: pre.kdfMemory * 1024, passes: pre.kdfIterations })
	: crypto.pbkdf2Sync(pw, email, pre.kdfIterations, 32, 'sha256')
const hash = crypto.pbkdf2Sync(mk, pw, 1, 32, 'sha256').toString('base64')

const tok = await call(`${base}/identity/connect/token`, {
	method: 'POST', headers: { ...H, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': Buffer.from(email).toString('base64url') },
	body: new URLSearchParams({ grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'web', deviceType: '14', deviceIdentifier: crypto.randomUUID(), deviceName: 'seed-2fa' }),
})
if (!tok.ok) { console.error('Login falhou:', tok.status, JSON.stringify(tok.data).slice(0, 200)); process.exit(1) }
const auth = { ...H, Authorization: `Bearer ${tok.data.access_token}`, 'Content-Type': 'application/json' }

const got = await call(`${base}/api/two-factor/get-authenticator`, { method: 'POST', headers: auth, body: JSON.stringify({ masterPasswordHash: hash }) })
if (!got.ok) { console.error('get-authenticator falhou:', got.status, JSON.stringify(got.data).slice(0, 300)); process.exit(1) }
// A chave vem aninhada em `authenticator.key` nesta versão do Vaultwarden.
const key = pick(pick(got.data, 'authenticator'), 'key') ?? pick(got.data, 'key'); const uvt = pick(got.data, 'userVerificationToken')
if (!key) { console.error('Resposta sem chave:', JSON.stringify(got.data).slice(0, 200)); process.exit(1) }

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const bits = [...key].map((c) => A.indexOf(c).toString(2).padStart(5, '0')).join('')
const secret = Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)))
const code = (t = Date.now()) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(Math.floor(t / 30000))); const h = crypto.createHmac('sha1', secret).update(b).digest(); const o = h[19] & 15; return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0') }

const put = await call(`${base}/api/two-factor/authenticator`, { method: 'PUT', headers: auth, body: JSON.stringify({ key, token: code(), masterPasswordHash: hash, userVerificationToken: uvt }) })
console.log(put.ok ? `2FA ativado em ${email}. Segredo TOTP (dev): ${key}` : `Falhou (${put.status}): ${JSON.stringify(put.data).slice(0, 300)}`)
