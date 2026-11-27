// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { DecryptedCipher } from '../crypto/cipher'

export type TypeFilter = 'all' | 'favorites' | 1 | 2 | 3 | 4

/** Itens decifrados só em memória (D11); limpos ao bloquear. */
export const useVault = defineStore('vault', () => {
	const items = ref<DecryptedCipher[]>([])
	const folders = ref<{ id: string; name: string }[]>([])
	const search = ref('')
	const typeFilter = ref<TypeFilter>('all')
	const folderFilter = ref<string | null>(null)
	const selectedId = ref<string | null>(null)

	const filtered = computed(() => {
		const q = search.value.trim().toLowerCase()
		return items.value
			.filter((i) => typeFilter.value === 'all' || (typeFilter.value === 'favorites' ? i.favorite : i.type === typeFilter.value))
			.filter((i) => folderFilter.value === null || i.folderId === folderFilter.value)
			.filter((i) => !q || i.name.toLowerCase().includes(q) || (i.login?.username ?? '').toLowerCase().includes(q) || (i.login?.uris ?? []).some((u) => u.toLowerCase().includes(q)))
			.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
	})
	const selected = computed(() => items.value.find((i) => i.id === selectedId.value) ?? null)

	function load(ci: DecryptedCipher[], fo: { id: string; name: string }[]) {
		items.value = ci
		folders.value = fo.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
		selectedId.value = null
	}
	function clear() {
		items.value = []; folders.value = []; search.value = ''; typeFilter.value = 'all'; folderFilter.value = null; selectedId.value = null
		// Os computed guardam o último valor até serem lidos de novo; reavaliar solta os itens decifrados.
		void filtered.value; void selected.value
	}
	return { items, folders, search, typeFilter, folderFilter, selectedId, filtered, selected, load, clear }
})
