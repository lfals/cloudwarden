<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div class="vault">
		<h1 class="sr-only">{{ displayName }}</h1>
		<div v-if="status || error" class="vault__feedback">
			<p role="status">{{ status }}</p>
			<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		</div>
		<nav class="vault__nav" :aria-label="t('cloudwarden', 'Filtros')">
			<NcButton class="vault__lock" @click="$emit('lock')">{{ t('cloudwarden', 'Bloquear') }}</NcButton>
			<NcButton v-for="f in typeFilters" :key="String(f.id)" class="nav" :class="{ 'nav--active': isTypeActive(f.id) }" variant="tertiary"
				:disabled="busy" :aria-pressed="isTypeActive(f.id)" @click="setType(f.id)">
				{{ f.label }}
			</NcButton>
			<h2 class="vault__nav-title">{{ t('cloudwarden', 'Pastas') }}</h2>
			<div v-for="fo in vault.folders" :key="fo.id" class="vault__folder">
				<NcButton class="nav vault__folder-btn" :class="{ 'nav--active': vault.folderFilter === fo.id }" variant="tertiary"
					:disabled="busy" :aria-pressed="vault.folderFilter === fo.id" @click="setFolder(fo.id)">
					{{ fo.name }}
				</NcButton>
				<NcActions :aria-label="t('cloudwarden', 'Ações da pasta {nome}', { nome: fo.name })" :disabled="busy">
					<NcActionButton close-after-click @click="openRename(fo)">{{ t('cloudwarden', 'Renomear') }}</NcActionButton>
					<NcActionButton close-after-click @click="askDeleteFolder(fo)">{{ t('cloudwarden', 'Excluir') }}</NcActionButton>
				</NcActions>
			</div>
			<NcButton class="nav" variant="tertiary" :disabled="busy" @click="openNewFolder">{{ t('cloudwarden', '+ Nova pasta') }}</NcButton>
			<template v-if="vault.organizations.length">
				<h2 class="vault__nav-title">{{ t('cloudwarden', 'Organizações') }}</h2>
				<NcButton v-for="o in vault.organizations" :key="o.id" class="nav" :class="{ 'nav--active': vault.orgFilter === o.id }" variant="tertiary"
					:disabled="busy" :aria-pressed="vault.orgFilter === o.id" @click="setOrg(o.id)">
					{{ o.name }}
				</NcButton>
			</template>
		</nav>

		<section class="vault__list" :class="{ 'vault__list--hidden': vault.selected || editing }" :aria-label="t('cloudwarden', 'Itens')">
			<div class="vault__list-head">
				<NcTextField v-model="vault.search" :label="t('cloudwarden', 'Buscar')" type="search" autocomplete="off" />
				<NcActions :aria-label="t('cloudwarden', 'Novo item')" :menu-name="t('cloudwarden', 'Novo')" variant="primary" :disabled="busy">
					<NcActionButton v-for="o in newTypes" :key="o.type" close-after-click @click="startNew(o.type)">{{ o.label }}</NcActionButton>
				</NcActions>
			</div>
			<p class="vault__count" aria-live="polite">{{ n('cloudwarden', '%n item', '%n itens', vault.filtered.length) }}</p>
			<ul v-if="vault.filtered.length" class="vault__items">
				<li v-for="i in vault.filtered" :key="i.id">
					<button type="button" class="item" :disabled="busy" :class="{ 'item--active': i.id === vault.selectedId }" :data-id="i.id"
						:aria-current="i.id === vault.selectedId ? 'true' : undefined" @click="open(i.id)">
						<span class="item__name">
							{{ i.name }}
							<template v-if="i.favorite"><span aria-hidden="true" class="item__fav"> ★</span><span class="sr-only"> {{ t('cloudwarden', 'Favorito') }}</span></template>
						</span>
						<span class="item__sub">{{ subtitle(i) }}</span>
					</button>
				</li>
			</ul>
			<NcEmptyContent v-else-if="vault.typeFilter === 'trash'" :name="t('cloudwarden', 'Lixeira vazia')" :description="t('cloudwarden', 'Itens movidos para a lixeira aparecem aqui.')" />
			<NcEmptyContent v-else-if="vault.items.length === 0" :name="t('cloudwarden', 'Cofre vazio')" :description="t('cloudwarden', 'Use “Novo” para criar o primeiro item.')" />
			<NcEmptyContent v-else :name="t('cloudwarden', 'Nenhum item encontrado')" :description="t('cloudwarden', 'Tente outro termo ou filtro.')" />
		</section>

		<section class="vault__detail" :class="{ 'vault__detail--visible': vault.selected || editing }" :aria-label="t('cloudwarden', 'Detalhe do item')">

			<CipherForm v-if="editing" :key="editing.cipher?.id ?? 'novo-' + editing.newType" :cipher="editing.cipher" :new-type="editing.newType" @saved="onSaved" @cancel="cancelEditing" @saving="busy = $event" />
			<template v-else>
				<NcButton v-if="vault.selected" class="vault__back" variant="tertiary" :disabled="busy" @click="back">
					<template #icon><span aria-hidden="true">←</span></template>
					{{ t('cloudwarden', 'Voltar') }}
				</NcButton>
				<CipherDetail v-if="vault.selected" ref="detail" :key="JSON.stringify([vault.selected.id, vault.selected.revisionDate, vault.selected.reprompt])" :cipher="vault.selected" :busy="busy"
					@edit="editing = { cipher: vault.selected! }" @favorite="toggleFavorite" @trash="trash" @restore="restore" @delete="confirmDelete = true"
					@download="downloadAttachment" @add-attachment="addAttachment" @remove-attachment="askRemoveAttachment" />
				<NcEmptyContent v-else class="vault__placeholder" :name="t('cloudwarden', 'Selecione um item')" />
			</template>
		</section>

		<ConfirmDialog v-model:open="confirmDelete" :title="t('cloudwarden', 'Excluir definitivamente?')"
			:message="t('cloudwarden', 'O item “{nome}” será apagado para sempre e não poderá ser recuperado.', { nome: vault.selected?.name ?? '' })"
			:confirm-label="t('cloudwarden', 'Excluir definitivamente')" @confirm="deleteForever" />
		<ConfirmDialog v-model:open="confirmAttachment" :title="t('cloudwarden', 'Remover o anexo?')"
			:message="t('cloudwarden', 'O anexo “{nome}” será apagado para sempre do servidor.', { nome: attachmentTarget?.name ?? '' })"
			:confirm-label="t('cloudwarden', 'Remover anexo')" @confirm="removeAttachment" />
		<ConfirmDialog v-model:open="confirmFolder" :title="t('cloudwarden', 'Excluir a pasta?')"
			:message="t('cloudwarden', 'A pasta “{nome}” será excluída. Os itens dentro dela não são apagados: ficam sem pasta.', { nome: folderTarget?.name ?? '' })"
			:confirm-label="t('cloudwarden', 'Excluir pasta')" @confirm="deleteFolder" />
		<NameDialog v-model:open="nameOpen" :title="folderTarget ? t('cloudwarden', 'Renomear pasta') : t('cloudwarden', 'Nova pasta')" :initial="folderTarget?.name" @save="saveFolder" />
	</div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { n, t } from '@nextcloud/l10n'
import NcActionButton from '@nextcloud/vue/components/NcActionButton'
import NcActions from '@nextcloud/vue/components/NcActions'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcEmptyContent from '@nextcloud/vue/components/NcEmptyContent'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import CipherDetail from './CipherDetail.vue'
import CipherForm from './CipherForm.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import NameDialog from './NameDialog.vue'
import { typeName } from './labels'
import { draftFromCipher, type DecryptedAttachment, type DecryptedCipher } from '../crypto/cipher'
import { MAX_ATTACHMENT_BYTES } from '../crypto/attachment'
import { saveFile } from '../download'
import { useSession } from '../stores/session'
import { VaultLockedError } from '../api/errors'
import { useVault, type TypeFilter } from '../stores/vault'

defineProps<{ displayName: string }>()
defineEmits<{ lock: [] }>()
const vault = useVault()
const session = useSession()
const detail = ref<{ focus?: () => void } | null>(null)

const editing = ref<{ cipher?: DecryptedCipher; newType?: number } | null>(null)
const busy = ref(false)
const status = ref('')
const error = ref('')
const confirmDelete = ref(false)
const confirmFolder = ref(false)
const confirmAttachment = ref(false)
const attachmentTarget = ref<DecryptedAttachment | null>(null)
const nameOpen = ref(false)
const folderTarget = ref<{ id: string; name: string } | null>(null)

// Chaves SSH só aparecem no menu quando o cofre tem alguma (não é um tipo que se cria aqui).
const typeFilters = computed<{ id: TypeFilter; label: string }[]>(() => [
	{ id: 'all', label: t('cloudwarden', 'Todos os itens') },
	{ id: 'favorites', label: t('cloudwarden', 'Favoritos') },
	{ id: 1, label: t('cloudwarden', 'Logins') },
	{ id: 2, label: t('cloudwarden', 'Notas') },
	{ id: 3, label: t('cloudwarden', 'Cartões') },
	{ id: 4, label: t('cloudwarden', 'Identidades') },
	...(vault.items.some((i) => i.type === 5) ? [{ id: 5 as TypeFilter, label: t('cloudwarden', 'Chaves SSH') }] : []),
	{ id: 'trash', label: t('cloudwarden', 'Lixeira') },
])
const newTypes = [1, 2, 3, 4].map((type) => ({ type, label: typeName(type) }))
const isTypeActive = (id: TypeFilter) => vault.typeFilter === id && vault.folderFilter === null
const isNarrow = () => window.matchMedia('(max-width: 900px)').matches

function setType(id: TypeFilter) { vault.typeFilter = id; vault.folderFilter = null; vault.orgFilter = null; vault.selectedId = null; editing.value = null }
function setFolder(id: string) { vault.folderFilter = vault.folderFilter === id ? null : id; vault.typeFilter = 'all'; vault.orgFilter = null; vault.selectedId = null; editing.value = null }
function setOrg(id: string) { vault.orgFilter = vault.orgFilter === id ? null : id; vault.typeFilter = 'all'; vault.folderFilter = null; vault.selectedId = null; editing.value = null }

async function open(id: string) {
	editing.value = null
	vault.selectedId = id
	await nextTick()
	if (isNarrow()) detail.value?.focus?.() // a lista some no mobile: leva o foco ao detalhe
}
async function back() {
	const id = vault.selectedId
	vault.selectedId = null
	await nextTick()
	focusList(id)
}
function focusList(id: string | null) {
	const row = id && document.querySelector<HTMLElement>(`.item[data-id="${CSS.escape(id)}"]`)
	const target = row || document.querySelector<HTMLElement>('.vault__list input')
	target?.focus()
}
async function cancelEditing() {
	editing.value = null
	await nextTick()
	if (vault.selected) detail.value?.focus?.()
	else focusList(null)
}
function subtitle(i: DecryptedCipher): string {
	if (i.unavailable) return i.unavailable
	const org = i.organizationName ? ` · ${i.organizationName}` : ''
	if (i.reprompt) return typeName(i.type) + org
	return (i.login?.username || i.login?.uris[0] || ({ 2: t('cloudwarden', 'Nota'), 3: t('cloudwarden', 'Cartão'), 4: t('cloudwarden', 'Identidade'), 5: t('cloudwarden', 'Chave SSH') } as Record<number, string>)[i.type] || '') + org
}

/** Executa uma operação de escrita com feedback (aviso para leitor de tela e erro visível). */
async function run(fn: () => Promise<unknown>, ok: string): Promise<boolean> {
	if (busy.value) return false
	busy.value = true
	error.value = ''
	status.value = ''
	try {
		await fn()
		status.value = ok
		return true
	} catch (e) {
		error.value = e instanceof VaultLockedError ? e.message : t('cloudwarden', 'Não foi possível concluir a operação. Tente novamente.')
		return false
	} finally {
		busy.value = false
	}
}

function startNew(type: number) { vault.selectedId = null; editing.value = { newType: type } }

async function onSaved(c: DecryptedCipher) {
	editing.value = null
	vault.typeFilter = c.deletedDate === null && vault.typeFilter === 'trash' ? 'all' : vault.typeFilter
	vault.selectedId = c.id
	status.value = t('cloudwarden', 'Item “{nome}” salvo.', { nome: c.name })
	await nextTick()
	detail.value?.focus?.()
}

async function toggleFavorite() {
	const c = vault.selected
	if (!c) return
	const d = draftFromCipher(c); d.favorite = !c.favorite
	await run(() => session.saveCipher(d, c.id), c.favorite ? t('cloudwarden', 'Removido dos favoritos.') : t('cloudwarden', 'Adicionado aos favoritos.'))
}
async function trash() {
	const c = vault.selected
	if (!c) return
	if (await run(() => session.trashCipher(c.id), t('cloudwarden', 'Item movido para a lixeira.'))) await back()
}
async function restore() {
	const c = vault.selected
	if (!c) return
	if (await run(() => session.restoreCipher(c.id), t('cloudwarden', 'Item restaurado.'))) await back()
}
async function deleteForever() {
	const c = vault.selected
	if (!c?.deletedDate || c.unavailable) return
	if (await run(() => session.deleteCipherForever(c.id), t('cloudwarden', 'Item excluído definitivamente.'))) await back()
}

async function downloadAttachment(a: DecryptedAttachment) {
	const c = vault.selected
	if (!c) return
	await run(async () => {
		const f = await session.downloadAttachment(c.id, a.id)
		try { saveFile(f.name, f.data) } finally { f.data.fill(0) }
	}, t('cloudwarden', 'Anexo “{nome}” baixado.', { nome: a.name }))
}
async function addAttachment(file: File) {
	const c = vault.selected
	if (!c) return
	if (file.size > MAX_ATTACHMENT_BYTES) {
		error.value = t('cloudwarden', 'O arquivo é grande demais (máximo de 25 MB)')
		return
	}
	// O Vaultwarden muda a revisão do item ao anexar: o detalhe é recriado, então o foco volta ao título.
	if (await run(async () => session.addAttachment(c.id, file.name, new Uint8Array(await file.arrayBuffer())), t('cloudwarden', 'Anexo “{nome}” adicionado.', { nome: file.name }))) {
		await nextTick()
		detail.value?.focus?.()
	}
}
function askRemoveAttachment(a: DecryptedAttachment) { attachmentTarget.value = a; confirmAttachment.value = true }
async function removeAttachment() {
	const c = vault.selected
	const a = attachmentTarget.value
	if (!c || !a) return
	if (await run(() => session.removeAttachment(c.id, a.id), t('cloudwarden', 'Anexo removido.'))) {
		await nextTick()
		detail.value?.focus?.()
	}
}

function openNewFolder() { folderTarget.value = null; nameOpen.value = true }
function openRename(f: { id: string; name: string }) { folderTarget.value = f; nameOpen.value = true }
function askDeleteFolder(f: { id: string; name: string }) { folderTarget.value = f; confirmFolder.value = true }
async function saveFolder(name: string) {
	await run(() => session.saveFolder(name, folderTarget.value?.id), folderTarget.value ? t('cloudwarden', 'Pasta renomeada.') : t('cloudwarden', 'Pasta criada.'))
}
async function deleteFolder() {
	const f = folderTarget.value
	if (f) await run(() => session.deleteFolder(f.id), t('cloudwarden', 'Pasta excluída.'))
}
</script>

<style scoped>
.vault { display: grid; grid-template-columns: 220px minmax(240px, 340px) 1fr; height: 100%; min-height: 0; color: var(--color-main-text); }
.vault__feedback { grid-column: 1 / -1; padding-inline: 16px; }
.vault:has(.vault__feedback) { grid-template-rows: auto 1fr; }
.vault__nav, .vault__list, .vault__detail { padding: 16px; overflow-y: auto; box-sizing: border-box; min-height: 0; }
.vault__nav { display: flex; flex-direction: column; gap: 4px; border-inline-end: 1px solid var(--color-border); }
.vault__nav :deep(.button-vue) { width: 100%; }
.vault__nav :deep(.button-vue__wrapper) { justify-content: flex-start; }
.vault__nav :deep(.button-vue__text) { text-align: start; }
.vault__lock { margin-bottom: 8px; }
.vault__nav .vault__lock :deep(.button-vue__wrapper) { justify-content: center; }
.nav--active { background: var(--color-primary-element-light) !important; font-weight: 600; }
.vault__nav-title { margin: 12px 0 4px; padding-inline: 12px; font-size: 13px; font-weight: 400; color: var(--color-text-maxcontrast); }
.vault__folder { display: flex; align-items: center; gap: 2px; }
.vault__folder .vault__folder-btn { flex: 1; min-width: 0; }
.vault__list { border-inline-end: 1px solid var(--color-border); display: flex; flex-direction: column; gap: 8px; }
.vault__list-head { display: flex; gap: 8px; align-items: flex-end; }
.vault__list-head > :first-child { flex: 1; min-width: 0; }
.vault__count { margin: 0; color: var(--color-text-maxcontrast); font-size: 13px; }
.vault__items { list-style: none; margin: 0 -12px; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.item { width: 100%; text-align: start; display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border: 0; border-inline-start: 3px solid transparent; background: transparent; color: inherit; border-radius: var(--border-radius-element, 8px); cursor: pointer; font-weight: normal; }
.item:hover { background: var(--color-background-hover); }
.item--active { background: var(--color-primary-element-light); border-inline-start-color: var(--color-primary-element); }
.item:focus-visible { outline: 2px solid var(--color-main-text); outline-offset: 1px; }
.item__name { font-weight: 600; overflow-wrap: anywhere; }
.item__sub { color: var(--color-text-maxcontrast); font-size: 13px; font-weight: normal; overflow-wrap: anywhere; }
.item__fav { color: var(--color-warning-text, #c88800); }
.vault__detail { display: flex; flex-direction: column; gap: 8px; }
.vault__detail .vault__back { display: none; align-self: flex-start; margin: 0 0 8px -12px; }
.vault__placeholder { margin: auto; }
.sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }

@media (max-width: 900px) {
	.vault:has(.vault__feedback) { grid-template-rows: auto auto 1fr; }
	.vault { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
	.vault__nav { flex-direction: row; align-items: center; flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; padding: 8px 16px; border-inline-end: 0; border-block-end: 1px solid var(--color-border); }
	.vault__nav :deep(.button-vue) { width: auto; flex-shrink: 0; }
	.vault__nav > * { flex-shrink: 0; }
	.vault__lock { margin: 0 8px 0 0; padding-inline-end: 8px; }
	.vault__nav-title { margin: 0 0 0 8px; padding: 0; }
	.vault__list { border-inline-end: 0; }
	.vault__list--hidden { display: none; }
	.vault__detail { display: none; }
	.vault__detail--visible { display: flex; }
	.vault__detail .vault__back { display: inline-flex; }
}
</style>
