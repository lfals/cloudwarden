// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Popula uma conta do Vaultwarden de DEV com itens variados (login+TOTP, nota, cartão, identidade, pasta).
// Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' node scripts/dev-seed.mjs [http://localhost:8222]
// Só para dev, com dados fictícios.
import crypto, { argon2Sync } from 'node:crypto'

const base = process.argv[2] ?? 'http://localhost:8222'
const email = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.CLOUDWARDEN_PASSWORD ?? ''
if (!email || !pw) { console.error('Defina CLOUDWARDEN_EMAIL e CLOUDWARDEN_PASSWORD'); process.exit(1) }

const H = { 'Bitwarden-Client-Version': '2026.10.1', 'Bitwarden-Client-Name': 'web', 'Device-Type': '14' }
const jget = async (u, o) => { const r = await fetch(u, o); const t = await r.text(); if (!r.ok) throw new Error(`${r.status} ${u}: ${t.slice(0, 200)}`); return t ? JSON.parse(t) : {} }
const pick = (o, n) => o[Object.keys(o).find((k) => k.toLowerCase() === n.toLowerCase())]

const pre = await jget(`${base}/identity/accounts/prelogin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
const mk = pre.kdf === 1
	? argon2Sync('argon2id', { message: Buffer.from(pw), nonce: crypto.createHash('sha256').update(email).digest(), parallelism: pre.kdfParallelism, tagLength: 32, memory: pre.kdfMemory * 1024, passes: pre.kdfIterations })
	: crypto.pbkdf2Sync(pw, email, pre.kdfIterations, 32, 'sha256')
const hash = crypto.pbkdf2Sync(mk, pw, 1, 32, 'sha256').toString('base64')
const expand = (i) => crypto.createHmac('sha256', mk).update(Buffer.concat([Buffer.from(i), Buffer.from([1])])).digest()

const tok = await jget(`${base}/identity/connect/token`, {
	method: 'POST',
	headers: { ...H, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': Buffer.from(email).toString('base64url') },
	body: new URLSearchParams({ grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'web', deviceType: '14', deviceIdentifier: crypto.randomUUID(), deviceName: 'seed' }),
})

const decryptWith = (s, enc, mac) => {
	const [iv, ct, m] = s.slice(2).split('|').map((x) => Buffer.from(x, 'base64'))
	const calc = crypto.createHmac('sha256', mac).update(Buffer.concat([iv, ct])).digest()
	if (!crypto.timingSafeEqual(calc, m)) throw new Error('MAC inválido')
	const d = crypto.createDecipheriv('aes-256-cbc', enc, iv)
	return Buffer.concat([d.update(ct), d.final()])
}
const userKey = decryptWith(pick(tok, 'Key'), expand('enc'), expand('mac'))
const enc = (v) => {
	if (v === null || v === undefined || v === '') return null
	const iv = crypto.randomBytes(16)
	const c = crypto.createCipheriv('aes-256-cbc', userKey.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(Buffer.from(String(v))), c.final()])
	const mac = crypto.createHmac('sha256', userKey.subarray(32)).update(Buffer.concat([iv, ct])).digest()
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${mac.toString('base64')}`
}
const auth = { ...H, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' }
const post = (p, b) => jget(`${base}${p}`, { method: 'POST', headers: auth, body: JSON.stringify(b) })

const me = pick(await jget(`${base}/api/sync?excludeDomains=true`, { headers: auth }), 'profile')
const userId = pick(me, 'id')
// Apaga os itens existentes para o seed ser idempotente.
for (const c of pick(await jget(`${base}/api/sync?excludeDomains=true`, { headers: auth }), 'ciphers')) await fetch(`${base}/api/ciphers/${pick(c,'id')}`, { method: 'DELETE', headers: auth })
// Reaproveita a primeira pasta existente (nomes são cifrados) para o seed poder rodar de novo.
const existing = pick(await jget(`${base}/api/sync?excludeDomains=true`, { headers: auth }), 'folders')
const folder = existing.length ? existing[0] : await post('/api/folders', { name: enc('Dev') })
const base_ = (type, name, extra) => ({ type, name: enc(name), notes: null, favorite: false, folderId: null, fields: [], reprompt: 0, encryptedFor: userId, ...extra })

const items = [
	base_(1, 'GitHub (teste)', { favorite: true, folderId: folder.id ?? folder.Id, notes: enc('Conta fictícia de teste'), login: { username: enc('octocat'), password: enc('s3nha-fict1cia!'), totp: enc('JBSWY3DPEHPK3PXP'), uris: [{ uri: enc('https://github.com') }] } }),
	base_(1, 'Sem TOTP', { login: { username: enc('user@exemplo.com'), password: enc('outra-senha'), totp: null, uris: [{ uri: enc('https://exemplo.com/login') }] } }),
	base_(2, 'Nota segura', { notes: enc('Linha 1\nLinha 2 com acentuação: ção, é, ü'), secureNote: { type: 0 } }),
	base_(3, 'Cartão fictício', { card: { cardholderName: enc('LUIS TESTE'), brand: enc('Visa'), number: enc('4111111111111111'), expMonth: enc('12'), expYear: enc('2030'), code: enc('123') } }),
	base_(4, 'Identidade fictícia', { identity: { title: enc('Sr.'), firstName: enc('Luis'), lastName: enc('Teste'), email: enc('luis@exemplo.com'), phone: enc('+55 11 99999-0000'), address1: enc('Rua Exemplo, 1'), city: enc('São Paulo'), country: enc('BR') } }),
	base_(1, 'Com campo custom', { fields: [{ type: 0, name: enc('Pergunta secreta'), value: enc('Nome do primeiro pet') }], login: { username: enc('custom'), password: enc('x'), uris: [] } }),
]
for (const it of items) await post('/api/ciphers', it)
const sync = await jget(`${base}/api/sync?excludeDomains=true`, { headers: auth })
console.log(`Seed ok em ${email}: ${pick(sync, 'ciphers').length} itens, ${pick(sync, 'folders').length} pasta(s).`)
