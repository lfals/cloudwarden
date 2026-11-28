// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Anexa um arquivo CIFRADO a um item de DEV (pessoal ou de organização) (como os clientes oficiais) e imprime as respostas reais do servidor.
// Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' node scripts/dev-attachment.mjs "Nome do item" arquivo.txt [http://localhost:8222]
// Só para dev, com dados fictícios.
import crypto, { argon2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const [itemName, file, baseArg] = process.argv.slice(2)
const base = baseArg ?? 'http://localhost:8222'
const email = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.CLOUDWARDEN_PASSWORD ?? ''
if (!email || !pw || !itemName || !file) { console.error('Uso: CLOUDWARDEN_EMAIL=… CLOUDWARDEN_PASSWORD=… node scripts/dev-attachment.mjs "Nome do item" arquivo'); process.exit(1) }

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
const parts = (s) => s.slice(2).split('|').map((x) => Buffer.from(x, 'base64'))
const decStr = (s, key) => { const [iv, ct] = parts(s); const d = crypto.createDecipheriv('aes-256-cbc', key.subarray(0, 32), iv); return Buffer.concat([d.update(ct), d.final()]) }
const encBuf = (buf, key) => { const iv = crypto.randomBytes(16); const c = crypto.createCipheriv('aes-256-cbc', key.subarray(0, 32), iv); const ct = Buffer.concat([c.update(buf), c.final()]); const mac = crypto.createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest(); return { iv, ct, mac } }
const encString = (buf, key) => { const e = encBuf(buf, key); return `2.${e.iv.toString('base64')}|${e.ct.toString('base64')}|${e.mac.toString('base64')}` }

const tok = await call(`${base}/identity/connect/token`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': Buffer.from(email).toString('base64url') },
	body: new URLSearchParams({ grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'web', deviceType: '14', deviceIdentifier: crypto.randomUUID(), deviceName: 'dev-attachment' }) })
if (!tok.ok) { console.error('Login falhou', tok.status); process.exit(1) }
const userKey = decStr(pick(tok.data, 'Key'), stretched)
const auth = { ...H, Authorization: `Bearer ${tok.data.access_token}` }
const json = { ...auth, 'Content-Type': 'application/json' }

const sync = (await call(`${base}/api/sync?excludeDomains=true`, { headers: auth })).data
// Chaves das organizações (RSA-OAEP SHA-1), para também anexar a itens de organização.
const userPrivate = crypto.createPrivateKey({ key: decStr(pick(tok.data, 'PrivateKey'), userKey), format: 'der', type: 'pkcs8' })
const orgKeys = new Map((pick(pick(sync, 'profile'), 'organizations') ?? []).filter((o) => pick(o, 'key')).map((o) => [pick(o, 'id'),
	crypto.privateDecrypt({ key: userPrivate, oaepHash: 'sha1', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(pick(o, 'key').slice(2), 'base64'))]))
const ownerKey = (c) => (pick(c, 'organizationId') ? orgKeys.get(pick(c, 'organizationId')) : userKey)
let target
for (const c of pick(sync, 'ciphers')) {
	const owner = ownerKey(c)
	if (owner && decStr(pick(c, 'name'), pick(c, 'key') ? decStr(pick(c, 'key'), owner) : owner).toString() === itemName) target = c
}
if (!target) { console.error(`Item "${itemName}" não encontrado`); process.exit(1) }
const cipherId = pick(target, 'id')
const cipherKey = pick(target, 'key') ? decStr(pick(target, 'key'), ownerKey(target)) : ownerKey(target)

const plain = readFileSync(file)
const attKey = crypto.randomBytes(64)
// Arquivo: EncArrayBuffer = [tipo 2][iv 16][mac 32][dados]
const e = encBuf(plain, attKey)
const encFile = Buffer.concat([Buffer.from([2]), e.iv, e.mac, e.ct])

const meta = await call(`${base}/api/ciphers/${cipherId}/attachment/v2`, { method: 'POST', headers: json, body: JSON.stringify({ key: encString(attKey, cipherKey), fileName: encString(Buffer.from(basename(file)), cipherKey), fileSize: encFile.length, adminRequest: false }) })
console.log('POST attachment/v2:', meta.status, JSON.stringify(meta.data).replace(/eyJ[\w.-]+/g, 'JWT…').slice(0, 500))
if (!meta.ok) process.exit(1)
const attId = pick(meta.data, 'attachmentId')
const form = new FormData()
form.append('data', new Blob([encFile]), 'x')
const up = await call(`${base}/api/ciphers/${cipherId}/attachment/${attId}`, { method: 'POST', headers: auth, body: form })
console.log('POST attachment/<id> (upload):', up.status, typeof up.data === 'string' ? up.data.slice(0, 100) : 'json')

const after = (await call(`${base}/api/sync?excludeDomains=true`, { headers: auth })).data
const c2 = pick(after, 'ciphers').find((c) => pick(c, 'id') === cipherId)
console.log('attachments no sync:', JSON.stringify(pick(c2, 'attachments')).replace(/2\.[\w+/=|]+/g, '2.…').slice(0, 500))
const dl = await call(`${base}/api/ciphers/${cipherId}/attachment/${attId}`, { headers: auth })
console.log('GET attachment/<id>:', dl.status, JSON.stringify(dl.data).replace(/eyJ[\w.-]+/g, 'JWT…').slice(0, 400))
const bin = await fetch(pick(dl.data, 'url'))
const buf = Buffer.from(await bin.arrayBuffer())
console.log('download:', bin.status, bin.headers.get('content-type'), buf.length, 'bytes; igual ao enviado:', buf.equals(encFile))
