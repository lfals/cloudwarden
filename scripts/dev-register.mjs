// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Cria uma conta no Vaultwarden de DEV sem usar o web vault (que exige HTTPS fora de localhost).
// Uso: CLOUDWARDEN_EMAIL=a@b.c CLOUDWARDEN_PASSWORD='senha' [CLOUDWARDEN_KDF=argon2] node scripts/dev-register.mjs [http://localhost:8222]
// Só para o ambiente de dev. Nunca use a sua conta real.
import crypto, { argon2Sync } from 'node:crypto'

const base = process.argv[2] ?? 'http://localhost:8222'
const email = (process.env.CLOUDWARDEN_EMAIL ?? '').trim().toLowerCase()
const pw = process.env.CLOUDWARDEN_PASSWORD ?? ''
if (!email || !pw) { console.error('Defina CLOUDWARDEN_EMAIL e CLOUDWARDEN_PASSWORD'); process.exit(1) }

const useArgon = (process.env.CLOUDWARDEN_KDF ?? '').toLowerCase().startsWith('argon')
// Padrões do Bitwarden: PBKDF2 600000; Argon2id 3 iterações, 64 MiB, 4 threads.
const ITER = useArgon ? 3 : 600000
const MEM_MIB = 64
const PAR = 4
const mk = useArgon
	? argon2Sync('argon2id', { message: Buffer.from(pw), nonce: crypto.createHash('sha256').update(email).digest(), parallelism: PAR, tagLength: 32, memory: MEM_MIB * 1024, passes: ITER })
	: crypto.pbkdf2Sync(pw, email, 600000, 32, 'sha256')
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
	kdf: useArgon ? 1 : 0, kdfIterations: ITER, kdfMemory: useArgon ? MEM_MIB : null, kdfParallelism: useArgon ? PAR : null,
	userSymmetricKey: encrypt(userKey, stretched),
	userAsymmetricKeys: { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), encryptedPrivateKey: encrypt(privateKey.export({ type: 'pkcs8', format: 'der' }), userKey) },
}))
console.log(r.ok ? `Conta criada: ${email} (${useArgon ? 'Argon2id' : 'PBKDF2'})` : `Falhou (${r.status}): ${(await r.text()).slice(0, 200)}`)
