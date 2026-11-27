// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useVault } from '../../src/stores/vault'
import type { DecryptedCipher } from '../../src/crypto/cipher'

const item = (id: string, name: string, extra: Partial<DecryptedCipher> = {}): DecryptedCipher =>
	({ id, type: 1, name, folderId: null, favorite: false, notes: '', fields: [], login: { username: 'u', password: 'p', totp: 'SEGREDO', uris: [] }, ...extra })

describe('vault store', () => {
	beforeEach(() => setActivePinia(createPinia()))

	it('filtra por busca, tipo e pasta', () => {
		const v = useVault()
		v.load([item('1', 'GitHub', { favorite: true, folderId: 'f' }), item('2', 'Nota', { type: 2, login: undefined })], [{ id: 'f', name: 'Dev' }])
		expect(v.filtered).toHaveLength(2)
		v.search = 'git'; expect(v.filtered.map((i) => i.id)).toEqual(['1'])
		v.search = ''; v.typeFilter = 2; expect(v.filtered.map((i) => i.id)).toEqual(['2'])
		v.typeFilter = 'favorites'; expect(v.filtered.map((i) => i.id)).toEqual(['1'])
		v.typeFilter = 'all'; v.folderFilter = 'f'; expect(v.filtered.map((i) => i.id)).toEqual(['1'])
	})
	it('clear() zera itens, seleção e os valores em cache dos computed', () => {
		const v = useVault()
		v.load([item('1', 'GitHub')], [])
		v.selectedId = '1'
		expect(v.selected?.login?.totp).toBe('SEGREDO'); expect(v.filtered).toHaveLength(1)
		v.clear()
		expect(v.items).toHaveLength(0); expect(v.selected).toBeNull(); expect(v.filtered).toHaveLength(0)
	})
})
