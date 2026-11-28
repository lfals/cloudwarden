// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Cria um item do tipo CHAVE SSH (tipo 5) numa conta de DEV, com uma chave ed25519 gerada na hora e cifrada como os
// clientes oficiais fazem. Idempotente: apaga o item "Chave SSH (teste)" anterior antes de criar.
// Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' node scripts/dev-seed-ssh.mjs [http://localhost:8222]
// Só para dev, com dados fictícios.
import crypto, { argon2Sync } from 'node:crypto'

const base = process.argv[2] ?? 'http://localhost:8222'
const email = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.CLOUDWARDEN_PASSWORD ?? ''
if (!email || !pw) { console.error('Defina CLOUDWARDEN_EMAIL e CLOUDWARDEN_PASSWORD'); process.exit(1) }
const NAME = 'Chave SSH (teste)'

const H = { 'Bitwarden-Client-Version': '2026.10.1', 'Bitwarden-Client-Name': 'web', 'Device-Type': '14' }
const call = async (u, o) => { const r = await fetch(u, o); const t = await r.text(); let j; try { j = JSON.parse(t) } catch { j = t } return { ok: r.ok, status: r.status, data: j } }
const pick = (o, n) => o && o[Object.keys(o).find((k) => k.toLowerCase() === n.toLowerCase())]
const pre = (await call(`${base}/identity/accounts/prelogin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })).data
const mk = pre.kdf === 1
	? argon2Sync('argon2id', { message: Buffer.from(pw), nonce: crypto.createHash('sha256').update(email).digest(), parallelism: pre.kdfParallelism, tagLength: 32, memory: pre.kdfMemory * 1024, passes: pre.kdfIterations })
	: crypto.pbkdf2Sync(pw, email, pre.kdfIterations, 32, 'sha256')
const hash = crypto.pbkdf2Sync(mk, pw, 1, 32, 'sha256').toString('base64')
const expand = (info) => crypto.createHmac('sha256', mk).update(Buffer.concat([Buffer.from(info), Buffer.from([1])])).digest()
const stretched = Buffer.concat([expand('enc'), expand('mac')])
const decStr = (s, key) => { const [iv, ct] = s.slice(2).split('|').map((x) => Buffer.from(x, 'base64')); const d = crypto.createDecipheriv('aes-256-cbc', key.subarray(0, 32), iv); return Buffer.concat([d.update(ct), d.final()]) }
const encStr = (v, key) => { const iv = crypto.randomBytes(16); const c = crypto.createCipheriv('aes-256-cbc', key.subarray(0, 32), iv); const ct = Buffer.concat([c.update(Buffer.from(String(v))), c.final()]); return `2.${iv.toString('base64')}|${ct.toString('base64')}|${crypto.createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest('base64')}` }

const tok = await call(`${base}/identity/connect/token`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': Buffer.from(email).toString('base64url') },
	body: new URLSearchParams({ grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'web', deviceType: '14', deviceIdentifier: crypto.randomUUID(), deviceName: 'dev-seed-ssh' }) })
if (!tok.ok) { console.error('Login falhou', tok.status); process.exit(1) }
const userKey = decStr(pick(tok.data, 'Key'), stretched)
const auth = { ...H, Authorization: `Bearer ${tok.data.access_token}`, 'Content-Type': 'application/json' }
const api = (method, path, body) => call(`${base}${path}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined })
const sync0 = (await api('GET', '/api/sync?excludeDomains=true')).data
const profileId = pick(pick(sync0, 'profile'), 'id')
for (const c of pick(sync0, 'ciphers')) {
	if (pick(c, 'organizationId')) continue
	const k = pick(c, 'key') ? decStr(pick(c, 'key'), userKey) : userKey
	if (decStr(pick(c, 'name'), k).toString() === NAME) await api('DELETE', `/api/ciphers/${pick(c, 'id')}`)
}

// Chave ed25519 real. Público no formato OpenSSH ("ssh-ed25519 AAAA…") e impressão digital SHA256, como nos clientes.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)
const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), raw])
const publicOpenSsh = `ssh-ed25519 ${blob.toString('base64')}`
const fingerprint = `SHA256:${crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim()

const r = await api('POST', '/api/ciphers', {
	type: 5, name: encStr(NAME, userKey), notes: encStr('Chave de teste (fictícia)', userKey), favorite: false, folderId: null, fields: [], reprompt: 0, encryptedFor: profileId,
	sshKey: { privateKey: encStr(privatePem, userKey), publicKey: encStr(publicOpenSsh, userKey), keyFingerprint: encStr(fingerprint, userKey) },
})
console.log(r.ok ? `Chave SSH criada em ${email} (${fingerprint})` : `Falhou (${r.status}): ${JSON.stringify(r.data).slice(0, 300)}`)
const sync = (await api('GET', '/api/sync?excludeDomains=true')).data
const item = pick(sync, 'ciphers').find((c) => pick(c, 'type') === 5)
console.log('formato no sync:', JSON.stringify(item, (k, v) => (typeof v === 'string' && v.length > 30 ? v.slice(0, 22) + '…' : v), 1).replace(/\n\s*/g, ' ').slice(0, 900))
