// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Usado por scripts/backup-restore-test.sh (issue 17): grava ou compara o conteúdo DECIFRADO do cofre.
//   CLOUDWARDEN_SNAPSHOT=write|compare CLOUDWARDEN_SNAPSHOT_FILE=/caminho.json CLOUDWARDEN_BASE=... CLOUDWARDEN_EMAIL=... CLOUDWARDEN_PASSWORD=...
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decryptCipher, decryptFolderName } from '../../src/crypto/cipher'
import { connect, type Json } from './helpers'

const MODE = process.env.CLOUDWARDEN_SNAPSHOT
const FILE = process.env.CLOUDWARDEN_SNAPSHOT_FILE ?? ''

describe.skipIf(!process.env.CLOUDWARDEN_INTEGRATION || !MODE)('snapshot do cofre', () => {
	it(`${MODE} snapshot`, async () => {
		const s = await connect(process.env.CLOUDWARDEN_BASE ?? 'http://localhost:8222', process.env.CLOUDWARDEN_EMAIL ?? '', process.env.CLOUDWARDEN_PASSWORD ?? '', 'snapshot')
		const data = await s.sync()
		const ciphers = await Promise.all((data.ciphers as Json[]).map(async (raw) => {
			const c = await decryptCipher(raw, s.key)
			return { id: c.id, type: c.type, name: c.name, notes: c.notes, username: c.login?.username, password: c.login?.password, fields: c.fields.length, deleted: c.deletedDate !== null, folderId: c.folderId }
		}))
		const folders = await Promise.all((data.folders as Json[]).map((f) => decryptFolderName(f, s.key)))
		const snapshot = {
			ciphers: ciphers.sort((a, b) => a.id.localeCompare(b.id)),
			folders: folders.sort((a, b) => a.id.localeCompare(b.id)),
		}
		expect(snapshot.ciphers.length, 'o cofre de teste precisa ter itens (rode scripts/dev-seed.mjs)').toBeGreaterThan(0)
		if (MODE === 'write') writeFileSync(FILE, JSON.stringify(snapshot, null, 2))
		else expect(snapshot).toEqual(JSON.parse(readFileSync(FILE, 'utf8')))
	})
})
