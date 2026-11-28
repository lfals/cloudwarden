// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Ativa o 2FA por e-mail numa conta de DEV. O código chega ao Mailpit (SMTP de teste do dev/compose.yaml).
// Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' node scripts/dev-enable-2fa-email.mjs [http://localhost:8222] [http://localhost:8025]
// Só para dev.
import crypto, { argon2Sync } from 'node:crypto'

const base = process.argv[2] ?? 'http://localhost:8222'
const mailpit = process.argv[3] ?? 'http://localhost:8025'
const email = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.CLOUDWARDEN_PASSWORD ?? ''
if (!email || !pw) { console.error('Defina CLOUDWARDEN_EMAIL e CLOUDWARDEN_PASSWORD'); process.exit(1) }

const H = { 'Bitwarden-Client-Version': '2026.10.1', 'Bitwarden-Client-Name': 'web', 'Device-Type': '14' }
const call = async (u, o) => { const r = await fetch(u, o); const t = await r.text(); let j; try { j = JSON.parse(t) } catch { j = t } return { ok: r.ok, status: r.status, data: j } }

const pre = (await call(`${base}/identity/accounts/prelogin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })).data
const mk = pre.kdf === 1
	? argon2Sync('argon2id', { message: Buffer.from(pw), nonce: crypto.createHash('sha256').update(email).digest(), parallelism: pre.kdfParallelism, tagLength: 32, memory: pre.kdfMemory * 1024, passes: pre.kdfIterations })
	: crypto.pbkdf2Sync(pw, email, pre.kdfIterations, 32, 'sha256')
const hash = crypto.pbkdf2Sync(mk, pw, 1, 32, 'sha256').toString('base64')

const tok = await call(`${base}/identity/connect/token`, {
	method: 'POST', headers: { ...H, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': Buffer.from(email).toString('base64url') },
	body: new URLSearchParams({ grant_type: 'password', username: email, password: hash, scope: 'api offline_access', client_id: 'web', deviceType: '14', deviceIdentifier: crypto.randomUUID(), deviceName: 'dev-2fa-email' }),
})
if (!tok.ok) { console.error('Login falhou:', tok.status, JSON.stringify(tok.data).slice(0, 200)); process.exit(1) }
const auth = { ...H, Authorization: `Bearer ${tok.data.access_token}`, 'Content-Type': 'application/json' }

const lastCode = async (afterTotal) => {
	for (let i = 0; i < 30; i++) {
		const list = (await call(`${mailpit}/api/v1/messages`)).data
		if (list.total > afterTotal) {
			const id = list.messages[0].ID
			const msg = (await call(`${mailpit}/api/v1/message/${id}`)).data
			const m = String(msg.Text ?? '').match(/\b(\d{6})\b/)
			if (m) return m[1]
		}
		await new Promise((r) => setTimeout(r, 500))
	}
	throw new Error('o e-mail com o código não chegou ao Mailpit')
}

// Versões recentes exigem o userVerificationToken devolvido por get-email nos passos seguintes.
const got = await call(`${base}/api/two-factor/get-email`, { method: 'POST', headers: auth, body: JSON.stringify({ masterPasswordHash: hash }) })
if (!got.ok) { console.error('get-email falhou:', got.status, JSON.stringify(got.data).slice(0, 300)); process.exit(1) }
const uvt = got.data.userVerificationToken ?? got.data.UserVerificationToken

const before = (await call(`${mailpit}/api/v1/messages`)).data.total
const send = await call(`${base}/api/two-factor/send-email`, { method: 'POST', headers: auth, body: JSON.stringify({ email, userVerificationToken: uvt }) })
if (!send.ok) { console.error('send-email falhou:', send.status, JSON.stringify(send.data).slice(0, 300)); process.exit(1) }
const code = await lastCode(before)
const put = await call(`${base}/api/two-factor/email`, { method: 'PUT', headers: auth, body: JSON.stringify({ email, token: code, userVerificationToken: uvt }) })
console.log(put.ok ? `2FA por e-mail ativado em ${email}` : `Falhou (${put.status}): ${JSON.stringify(put.data).slice(0, 300)}`)
