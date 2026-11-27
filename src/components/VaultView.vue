<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div class="vault">
		<aside class="vault__nav" :aria-label="t('cofre', 'Filtros')">
			<NcButton v-for="f in typeFilters" :key="String(f.id)" :variant="vault.typeFilter === f.id && vault.folderFilter === null ? 'primary' : 'tertiary'" wide
				@click="setType(f.id)">
				{{ f.label }}
			</NcButton>
			<h3 v-if="vault.folders.length" class="vault__nav-title">{{ t('cofre', 'Pastas') }}</h3>
			<NcButton v-for="fo in vault.folders" :key="fo.id" :variant="vault.folderFilter === fo.id ? 'primary' : 'tertiary'" wide @click="setFolder(fo.id)">
				{{ fo.name }}
			</NcButton>
			<NcButton class="vault__lock" wide @click="$emit('lock')">{{ t('cofre', 'Bloquear') }}</NcButton>
		</aside>

		<section class="vault__list" :class="{ 'vault__list--hidden': vault.selected }" :aria-label="t('cofre', 'Itens')">
			<NcTextField v-model="vault.search" :label="t('cofre', 'Buscar')" type="search" autocomplete="off" />
			<p class="vault__count">{{ n('cofre', '%n item', '%n itens', vault.filtered.length) }}</p>
			<ul v-if="vault.filtered.length" class="vault__items">
				<li v-for="i in vault.filtered" :key="i.id">
					<button type="button" class="item" :class="{ 'item--active': i.id === vault.selectedId }" @click="vault.selectedId = i.id">
						<span class="item__name">{{ i.name }}<span v-if="i.favorite" class="item__fav" :title="t('cofre', 'Favorito')"> ★</span></span>
						<span class="item__sub">{{ subtitle(i) }}</span>
					</button>
				</li>
			</ul>
			<NcEmptyContent v-else :name="t('cofre', 'Nenhum item encontrado')" />
		</section>

		<section class="vault__detail" :class="{ 'vault__detail--visible': vault.selected }">
			<NcButton v-if="vault.selected" class="vault__back" variant="tertiary" @click="vault.selectedId = null">{{ t('cofre', '← Voltar') }}</NcButton>
			<CipherDetail v-if="vault.selected" :cipher="vault.selected" />
			<NcEmptyContent v-else class="vault__placeholder" :name="t('cofre', 'Selecione um item')" />
		</section>
	</div>
</template>

<script setup lang="ts">
import { n, t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import NcEmptyContent from '@nextcloud/vue/components/NcEmptyContent'
import CipherDetail from './CipherDetail.vue'
import { useVault, type TypeFilter } from '../stores/vault'
import type { DecryptedCipher } from '../crypto/cipher'

defineEmits<{ lock: [] }>()
const vault = useVault()

const typeFilters: { id: TypeFilter; label: string }[] = [
	{ id: 'all', label: t('cofre', 'Todos os itens') },
	{ id: 'favorites', label: t('cofre', 'Favoritos') },
	{ id: 1, label: t('cofre', 'Logins') },
	{ id: 2, label: t('cofre', 'Notas') },
	{ id: 3, label: t('cofre', 'Cartões') },
	{ id: 4, label: t('cofre', 'Identidades') },
]
function setType(id: TypeFilter) { vault.typeFilter = id; vault.folderFilter = null; vault.selectedId = null }
function setFolder(id: string) { vault.folderFilter = vault.folderFilter === id ? null : id; vault.typeFilter = 'all'; vault.selectedId = null }
function subtitle(i: DecryptedCipher): string {
	if (i.unavailable) return i.unavailable
	return i.login?.username || i.login?.uris[0] || ({ 2: t('cofre', 'Nota'), 3: t('cofre', 'Cartão'), 4: t('cofre', 'Identidade') } as Record<number, string>)[i.type] || ''
}
</script>

<style scoped>
.vault { display: grid; grid-template-columns: 220px minmax(240px, 340px) 1fr; height: 100%; min-height: 0; color: var(--color-main-text); }
.vault__nav, .vault__list, .vault__detail { padding: 16px; overflow-y: auto; box-sizing: border-box; min-height: 0; }
.vault__nav { display: flex; flex-direction: column; gap: 4px; border-inline-end: 1px solid var(--color-border); }
.vault__nav-title { margin: 12px 0 4px; font-size: 13px; color: var(--color-text-maxcontrast); }
.vault__lock { margin-top: auto; }
.vault__nav .vault__lock :deep(.button-vue__wrapper) { justify-content: center; }
.vault__list { border-inline-end: 1px solid var(--color-border); display: flex; flex-direction: column; gap: 8px; }
.vault__count { margin: 0; color: var(--color-text-maxcontrast); font-size: 13px; }
.vault__items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.item { width: 100%; text-align: start; display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border: 0; background: transparent; color: inherit; border-radius: var(--border-radius-element, 8px); cursor: pointer; }
.item:hover { background: var(--color-background-hover); }
.item--active { background: var(--color-primary-element-light); }
.item:focus-visible { outline: 2px solid var(--color-main-text); outline-offset: 1px; }
.item__name { font-weight: 600; overflow-wrap: anywhere; }
.item__sub { color: var(--color-text-maxcontrast); font-size: 13px; overflow-wrap: anywhere; }
.item__fav { color: var(--color-warning-text, #c88800); }
.vault__detail .vault__back { display: none; margin-bottom: 8px; }
.vault__nav :deep(.button-vue__wrapper) { justify-content: flex-start; }
.vault__nav :deep(.button-vue__text) { text-align: start; }

@media (max-width: 900px) {
	.vault { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
	.vault__nav { flex-direction: row; flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; padding: 8px 16px; border-inline-end: 0; border-block-end: 1px solid var(--color-border); }
	.vault__nav :deep(.button-vue) { width: auto; flex-shrink: 0; }
	.vault__nav > * { flex-shrink: 0; }
	.vault__nav-title { display: none; }
	.vault__lock { margin-top: 0; order: -1; width: auto; }
	.vault__list { border-inline-end: 0; }
	.vault__list--hidden { display: none; }
	.vault__detail { display: none; }
	.vault__detail--visible { display: block; }
	.vault__detail .vault__back { display: inline-flex; }
}
</style>
