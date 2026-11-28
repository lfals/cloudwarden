// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Chave SSH (tipo 5) contra o Vaultwarden REAL. Pré-requisito: `node scripts/dev-seed-ssh.mjs` na conta de teste.
//   CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=… CLOUDWARDEN_PASSWORD=… npx vitest run tests/integration/ssh-key.spec.ts
import { describe, expect, it } from 'vitest'
import { decryptCipher } from '../../src/crypto/cipher'
import { connect, type Json } from './helpers'

describe.skipIf(!process.env.CLOUDWARDEN_INTEGRATION)('chave SSH no Vaultwarden real', () => {
	it('decifra o item de tipo 5 com o código do app, sem marcá-lo como indisponível', async () => {
		const s = await connect(process.env.CLOUDWARDEN_BASE ?? 'http://localhost:8222', process.env.CLOUDWARDEN_EMAIL ?? '', process.env.CLOUDWARDEN_PASSWORD ?? '', 'ssh')
		const raw = ((await s.sync()).ciphers as Json[]).filter((c) => c.type === 5)
		expect(raw.length, 'a conta precisa ter uma chave SSH (scripts/dev-seed-ssh.mjs)').toBeGreaterThan(0)
		const items = await Promise.all(raw.map((c) => decryptCipher(c, s.key)))
		const item = items.find((i) => i.name === 'Chave SSH (teste)')!
		expect(item).toBeDefined()
		expect(item.unavailable).toBeUndefined()
		expect(item).toMatchObject({ type: 5, readOnly: true, readOnlyReason: 'type', notes: 'Chave de teste (fictícia)' })
		expect(item.sshKey!.publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/=]+$/)
		expect(item.sshKey!.keyFingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
		expect(item.sshKey!.privateKey).toMatch(/^-----BEGIN (OPENSSH |)PRIVATE KEY-----/)
	})
})
