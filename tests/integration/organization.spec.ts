// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Itens de ORGANIZAÇÃO contra o Vaultwarden real. Pré-requisito: `node scripts/dev-seed-org.mjs` na conta de teste.
//   CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=teste@exemplo.com CLOUDWARDEN_PASSWORD=... npx vitest run tests/integration/organization.spec.ts
import { describe, expect, it } from 'vitest'
import { decryptCipher, decryptCollection } from '../../src/crypto/cipher'
import { decryptOrganizations, importUserPrivateKey } from '../../src/crypto/orgKeys'
import { connect, type Json } from './helpers'

describe.skipIf(!process.env.CLOUDWARDEN_INTEGRATION)('organização no Vaultwarden real', () => {
	it('decifra a chave da organização (RSA-OAEP), os itens e as coleções com o código do app', async () => {
		const s = await connect(process.env.CLOUDWARDEN_BASE ?? 'http://localhost:8222', process.env.CLOUDWARDEN_EMAIL ?? '', process.env.CLOUDWARDEN_PASSWORD ?? '', 'org')
		const data = await s.sync()
		const rawOrgs = ((data.profile as Json).organizations as Json[]) ?? []
		expect(rawOrgs.length, 'a conta precisa ter a organização de teste (scripts/dev-seed-org.mjs)').toBeGreaterThan(0)

		const rsa = await importUserPrivateKey(s.privateKey, s.key)
		const orgs = await decryptOrganizations(rawOrgs, rsa)
		expect([...orgs.values()].map((o) => o.name)).toContain('Equipe de teste')

		const ciphers = await Promise.all((data.ciphers as Json[]).map((c) => decryptCipher(c, s.key, orgs)))
		const org = ciphers.filter((c) => c.organizationId)
		expect(org.map((c) => c.name).sort()).toEqual(['Nota da equipe (org)', 'Servidor de produção (org)'])
		for (const c of org) { expect(c.unavailable).toBeUndefined(); expect(c.readOnly).toBe(true); expect(c.organizationName).toBe('Equipe de teste') }
		const server = org.find((c) => c.type === 1)!
		expect(server.login).toMatchObject({ username: 'deploy', password: 'senha-da-org-1', uris: ['https://prod.exemplo.com'] })
		expect(server.fields[0]).toMatchObject({ name: 'Token', value: 'tok-org-123', hidden: true })
		expect(server.notes).toBe('Acesso compartilhado da equipe')

		const collections = (await Promise.all(((data.collections as Json[]) ?? []).map((c) => decryptCollection(c, orgs)))).filter(Boolean)
		expect(collections.map((c) => c!.name)).toContain('Infraestrutura')
		expect(server.collectionIds).toContain(collections.find((c) => c!.name === 'Infraestrutura')!.id)

		// Itens pessoais seguem funcionando na mesma conta.
		expect(ciphers.filter((c) => !c.organizationId).every((c) => !c.unavailable)).toBe(true)
	})
})
