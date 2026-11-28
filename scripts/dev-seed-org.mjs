// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Cria uma ORGANIZAÇÃO de teste no Vaultwarden de DEV, com uma coleção e dois itens (um com anexo opcional).
// A chave da organização é cifrada com a chave pública RSA do usuário (EncString tipo 4), como nos clientes oficiais.
// Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' node scripts/dev-seed-org.mjs [http://localhost:8222]
// Só para dev, com dados fictícios. Idempotente: se a organização "Equipe de teste" já existe, não cria outra.
import crypto, { argon2Sync } from 'node:crypto'

const base = process.argv[2] ?? 'http://localhost:8222'
const email = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.CLOUDWARDEN_PASSWORD ?? ''
if (!email || !pw) { console.error('Defina CLOUDWARDEN_EMAIL e CLOUDWARDEN_PASSWORD'); process.exit(1) }
const ORG_NAME = 'Equipe de teste'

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

const encryptWith = (buf, key) => {
	const iv = crypto.randomBytes(16)
	const c = crypto.createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(buf), c.final()])
	const mac = crypto.createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest()
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${mac.toString('base64')}`
}
const decryptWith = (s, key) => {
	const [iv, ct] = s.slice(2).split('|').map((x) => Buffer.from(x, 'base64'))
	const d = crypto.createDecipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	return Buffer.concat([d.update(ct), d.final()])
}

const tok = await call(`${base}/identity/connect/token`, {
	method: 'POST', headers: { ...H, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': Buffer.from(email).toString('base64url') },
	body: new URLSearchParams({ grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'web', deviceType: '14', deviceIdentifier: crypto.randomUUID(), deviceName: 'dev-seed-org' }),
})
if (!tok.ok) { console.error('Login falhou:', tok.status, JSON.stringify(tok.data).slice(0, 200)); process.exit(1) }
const userKey = decryptWith(pick(tok.data, 'Key'), stretched)
const userPrivate = crypto.createPrivateKey({ key: decryptWith(pick(tok.data, 'PrivateKey'), userKey), format: 'der', type: 'pkcs8' })
const userPublic = crypto.createPublicKey(userPrivate)
const auth = { ...H, Authorization: `Bearer ${tok.data.access_token}`, 'Content-Type': 'application/json' }
const api = (method, path, body) => call(`${base}${path}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined })

const sync0 = (await api('GET', '/api/sync?excludeDomains=true')).data
const profile = pick(sync0, 'profile')
const existing = (pick(profile, 'organizations') ?? []).find((o) => pick(o, 'name') === ORG_NAME)
let orgId = existing && pick(existing, 'id')
let orgKey

if (existing) {
	orgKey = crypto.privateDecrypt({ key: userPrivate, oaepHash: 'sha1', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(pick(existing, 'key').slice(2), 'base64'))
	console.log(`Organização já existe: ${orgId}`)
} else {
	orgKey = crypto.randomBytes(64)
	const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
	const created = await api('POST', '/api/organizations', {
		name: ORG_NAME, billingEmail: email, planType: 0,
		key: '4.' + crypto.publicEncrypt({ key: userPublic, oaepHash: 'sha1', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, orgKey).toString('base64'),
		keys: { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), encryptedPrivateKey: encryptWith(privateKey.export({ type: 'pkcs8', format: 'der' }), orgKey) },
		collectionName: encryptWith(Buffer.from('Infraestrutura'), orgKey),
	})
	if (!created.ok) { console.error('Criar organização falhou:', created.status, JSON.stringify(created.data).slice(0, 400)); process.exit(1) }
	orgId = pick(created.data, 'id')
	console.log(`Organização criada: ${orgId}`)
}

const sync1 = (await api('GET', '/api/sync?excludeDomains=true')).data
const collection = (pick(sync1, 'collections') ?? []).find((c) => pick(c, 'organizationId') === orgId)
if (!collection) { console.error('Coleção não encontrada no sync'); process.exit(1) }
const collectionId = pick(collection, 'id')

const enc = (v) => encryptWith(Buffer.from(String(v)), orgKey)
const mine = (pick(sync1, 'ciphers') ?? []).filter((c) => pick(c, 'organizationId') === orgId)
for (const c of mine) await api('DELETE', `/api/ciphers/${pick(c, 'id')}`) // idempotente
const items = [
	{ type: 1, name: enc('Servidor de produção (org)'), notes: enc('Acesso compartilhado da equipe'), favorite: false, folderId: null, fields: [{ type: 1, name: enc('Token'), value: enc('tok-org-123') }], reprompt: 0, organizationId: orgId, encryptedFor: pick(profile, 'id'),
		login: { username: enc('deploy'), password: enc('senha-da-org-1'), totp: null, uris: [{ uri: enc('https://prod.exemplo.com') }] } },
	{ type: 2, name: enc('Nota da equipe (org)'), notes: enc('Plano de rotação das chaves'), favorite: false, folderId: null, fields: [], reprompt: 0, organizationId: orgId, encryptedFor: pick(profile, 'id'), secureNote: { type: 0 } },
]
for (const cipher of items) {
	const r = await api('POST', '/api/ciphers/create', { cipher, collectionIds: [collectionId] })
	if (!r.ok) { console.error('Criar item da organização falhou:', r.status, JSON.stringify(r.data).slice(0, 400)); process.exit(1) }
}
const sync2 = (await api('GET', '/api/sync?excludeDomains=true')).data
console.log(`Seed da organização ok em ${email}: ${(pick(sync2, 'ciphers') ?? []).filter((c) => pick(c, 'organizationId') === orgId).length} itens na coleção.`)
