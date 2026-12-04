// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { getCanonicalLocale } from '@nextcloud/l10n'
import type { DecryptedCipher } from '../crypto/cipher'

export type TypeFilter = 'all' | 'favorites' | 'trash' | 1 | 2 | 3 | 4 | 5

/** Itens decifrados só em memória (D11); limpos ao bloquear. */
export const useVault = defineStore('vault', () => {
	const items = ref<DecryptedCipher[]>([])
	const folders = ref<{ id: string; name: string }[]>([])
	const search = ref('')
	const typeFilter = ref<TypeFilter>('all')
	const folderFilter = ref<string | null>(null)
	/** Organizações cujos itens foram decifrados (somente leitura) e as coleções delas. */
	const organizations = ref<{ id: string; name: string }[]>([])
	const collections = ref<{ id: string; name: string; organizationId: string }[]>([])
	const orgFilter = ref<string | null>(null)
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
			.filter((i) => orgFilter.value === null || i.organizationId === orgFilter.value)
			.filter((i) => !q || i.name.toLowerCase().includes(q) || (!i.reprompt && ((i.login?.username ?? '').toLowerCase().includes(q) || (i.login?.uris ?? []).some((u) => u.toLowerCase().includes(q)))))
			.sort((a, b) => a.name.localeCompare(b.name, getCanonicalLocale()))
	})
	const selected = computed(() => items.value.find((i) => i.id === selectedId.value) ?? null)

	function load(ci: DecryptedCipher[], fo: { id: string; name: string }[], rawItems: Record<string, unknown>[] = [], orgData?: { organizations: { id: string; name: string }[]; collections: { id: string; name: string; organizationId: string }[] }) {
		items.value = ci
		folders.value = fo.sort((a, b) => a.name.localeCompare(b.name, getCanonicalLocale()))
		organizations.value = [...(orgData?.organizations ?? [])].sort((a, b) => a.name.localeCompare(b.name, getCanonicalLocale()))
		collections.value = [...(orgData?.collections ?? [])].sort((a, b) => a.name.localeCompare(b.name, getCanonicalLocale()))
		if (orgFilter.value !== null && !organizations.value.some((o) => o.id === orgFilter.value)) orgFilter.value = null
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
		items.value = []; folders.value = []; organizations.value = []; collections.value = []; search.value = ''; typeFilter.value = 'all'; folderFilter.value = null; orgFilter.value = null; selectedId.value = null
		// Os computed guardam o último valor até serem lidos de novo; reavaliar solta os itens decifrados.
		void filtered.value; void selected.value
	}
	return { items, folders, organizations, collections, orgFilter, search, typeFilter, folderFilter, selectedId, filtered, selected, load, upsert, remove, rawOf, clear }
})
