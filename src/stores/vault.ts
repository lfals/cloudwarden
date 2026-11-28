// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { DecryptedCipher } from '../crypto/cipher'

export type TypeFilter = 'all' | 'favorites' | 'trash' | 1 | 2 | 3 | 4

/** Itens decifrados só em memória (D11); limpos ao bloquear. */
export const useVault = defineStore('vault', () => {
	const items = ref<DecryptedCipher[]>([])
	const folders = ref<{ id: string; name: string }[]>([])
	const search = ref('')
	const typeFilter = ref<TypeFilter>('all')
	const folderFilter = ref<string | null>(null)
	const selectedId = ref<string | null>(null)
	/** Itens originais do servidor (cifrados), necessários para editar preservando campos desconhecidos. Não reativo. */
	let raws = new Map<string, Record<string, unknown>>()

	const filtered = computed(() => {
		const q = search.value.trim().toLowerCase()
		const trash = typeFilter.value === 'trash'
		return items.value
			.filter((i) => (trash ? (i.deletedDate ?? null) !== null : (i.deletedDate ?? null) === null))
			.filter((i) => typeFilter.value === 'all' || trash || (typeFilter.value === 'favorites' ? i.favorite : i.type === typeFilter.value))
			.filter((i) => folderFilter.value === null || i.folderId === folderFilter.value)
			.filter((i) => !q || i.name.toLowerCase().includes(q) || (!i.reprompt && ((i.login?.username ?? '').toLowerCase().includes(q) || (i.login?.uris ?? []).some((u) => u.toLowerCase().includes(q)))))
			.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
	})
	const selected = computed(() => items.value.find((i) => i.id === selectedId.value) ?? null)

	function load(ci: DecryptedCipher[], fo: { id: string; name: string }[], rawItems: Record<string, unknown>[] = []) {
		items.value = ci
		folders.value = fo.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
		raws = new Map(rawItems.map((r) => [String(r.id ?? r.Id), r]))
		selectedId.value = null
	}
	/** Insere ou troca um item depois de uma escrita bem-sucedida. */
	function upsert(c: DecryptedCipher, raw: Record<string, unknown>) {
		const i = items.value.findIndex((x) => x.id === c.id)
		if (i >= 0) items.value.splice(i, 1, c)
		else items.value.push(c)
		raws.set(c.id, raw)
	}
	function remove(id: string) {
		items.value = items.value.filter((x) => x.id !== id)
		raws.delete(id)
		if (selectedId.value === id) selectedId.value = null
	}
	const rawOf = (id: string) => raws.get(id)
	function clear() {
		raws = new Map()
		items.value = []; folders.value = []; search.value = ''; typeFilter.value = 'all'; folderFilter.value = null; selectedId.value = null
		// Os computed guardam o último valor até serem lidos de novo; reavaliar solta os itens decifrados.
		void filtered.value; void selected.value
	}
	return { items, folders, search, typeFilter, folderFilter, selectedId, filtered, selected, load, upsert, remove, rawOf, clear }
})
