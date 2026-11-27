// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Cria uma conta no Vaultwarden de DEV sem usar o web vault (que exige HTTPS fora de localhost).
// Uso: COFRE_EMAIL=a@b.c COFRE_PASSWORD='senha' node scripts/dev-register.mjs [http://localhost:8222]
// Só para o ambiente de dev. Nunca use a sua conta real.
import crypto from 'node:crypto'

const base = process.argv[2] ?? 'http://localhost:8222'
const email = (process.env.COFRE_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.COFRE_PASSWORD ?? ''
if (!email || !pw) { console.error('Defina COFRE_EMAIL e COFRE_PASSWORD'); process.exit(1) }

const ITER = 600000
const mk = crypto.pbkdf2Sync(pw, email, ITER, 32, 'sha256')
const hash = crypto.pbkdf2Sync(mk, pw, 1, 32, 'sha256').toString('base64')
const expand = (info) => crypto.createHmac('sha256', mk).update(Buffer.concat([Buffer.from(info), Buffer.from([1])])).digest()
const encrypt = (buf, key) => {
	const iv = crypto.randomBytes(16)
	const c = crypto.createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
	const ct = Buffer.concat([c.update(buf), c.final()])
	const mac = crypto.createHmac('sha256', key.subarray(32)).update(Buffer.concat([iv, ct])).digest()
	return `2.${iv.toString('base64')}|${ct.toString('base64')}|${mac.toString('base64')}`
}
const stretched = Buffer.concat([expand('enc'), expand('mac')])
const userKey = crypto.randomBytes(64)
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const json = (b) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })

const tok = await (await fetch(`${base}/identity/accounts/register/send-verification-email`, json({ email, name: email.split('@')[0], receiveMarketingEmails: false }))).text()
const r = await fetch(`${base}/identity/accounts/register/finish`, json({
	email, emailVerificationToken: tok, masterPasswordHash: hash, masterPasswordHint: null,
	kdf: 0, kdfIterations: ITER, kdfMemory: null, kdfParallelism: null,
	userSymmetricKey: encrypt(userKey, stretched),
	userAsymmetricKeys: { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), encryptedPrivateKey: encrypt(privateKey.export({ type: 'pkcs8', format: 'der' }), userKey) },
}))
console.log(r.ok ? `Conta criada: ${email}` : `Falhou (${r.status}): ${(await r.text()).slice(0, 200)}`)
