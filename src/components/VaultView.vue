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
		<div class="vault__sidebar">
			<nav class="vault__nav" :aria-label="t('cloudwarden', 'Filters')">
				<NcButton v-for="f in typeFilters" :key="String(f.id)" class="nav" :class="{ 'nav--active': isTypeActive(f.id) }" variant="tertiary"
					:disabled="busy" :aria-pressed="isTypeActive(f.id)" @click="setType(f.id)">
					{{ f.label }}
				</NcButton>
				<h2 class="vault__nav-title">{{ t('cloudwarden', 'Folders') }}</h2>
				<div v-for="fo in vault.folders" :key="fo.id" class="vault__folder">
					<NcButton class="nav vault__folder-btn" :class="{ 'nav--active': vault.folderFilter === fo.id }" variant="tertiary"
						:disabled="busy" :aria-pressed="vault.folderFilter === fo.id" @click="setFolder(fo.id)">
						{{ fo.name }}
					</NcButton>
					<NcActions :aria-label="t('cloudwarden', 'Actions for folder {nome}', { nome: fo.name })" :disabled="busy">
						<NcActionButton close-after-click @click="openRename(fo)">{{ t('cloudwarden', 'Rename') }}</NcActionButton>
						<NcActionButton close-after-click @click="askDeleteFolder(fo)">{{ t('cloudwarden', 'Delete') }}</NcActionButton>
					</NcActions>
				</div>
				<NcButton class="nav" variant="tertiary" :disabled="busy" @click="openNewFolder">{{ t('cloudwarden', '+ New folder') }}</NcButton>
				<template v-if="vault.organizations.length">
					<h2 class="vault__nav-title">{{ t('cloudwarden', 'Organizations') }}</h2>
					<NcButton v-for="o in vault.organizations" :key="o.id" class="nav" :class="{ 'nav--active': vault.orgFilter === o.id }" variant="tertiary"
						:disabled="busy" :aria-pressed="vault.orgFilter === o.id" @click="setOrg(o.id)">
						{{ o.name }}
					</NcButton>
				</template>
			</nav>
			<div class="vault__options">
				<!-- O menu não é desabilitado inteiro: bloquear precisa funcionar mesmo com uma operação em andamento. -->
				<NcActions ref="optionsMenu" :aria-label="t('cloudwarden', 'Options')" :menu-name="t('cloudwarden', 'Options')" variant="tertiary">
					<NcActionButton close-after-click @click="$emit('lock')">{{ t('cloudwarden', 'Lock') }}</NcActionButton>
					<NcActionButton close-after-click :disabled="busy" @click="generatorOpen = true">{{ t('cloudwarden', 'Generator') }}</NcActionButton>
					<NcActionButton v-if="quickSupported" close-after-click :disabled="busy" @click="toggleQuickUnlock">
						{{ quickEnabled ? t('cloudwarden', 'Disable quick unlock') : t('cloudwarden', 'Enable quick unlock') }}
					</NcActionButton>
				</NcActions>
			</div>
		</div>

		<section class="vault__list" :class="{ 'vault__list--hidden': vault.selected || editing }" :aria-label="t('cloudwarden', 'Items')">
			<div class="vault__list-head">
				<NcTextField v-model="vault.search" :label="t('cloudwarden', 'Search')" type="search" autocomplete="off" />
				<NcActions :aria-label="t('cloudwarden', 'New item')" :menu-name="t('cloudwarden', 'New')" variant="primary" :disabled="busy">
					<NcActionButton v-for="o in newTypes" :key="o.type" close-after-click @click="startNew(o.type)">{{ o.label }}</NcActionButton>
				</NcActions>
			</div>
			<p class="vault__count" aria-live="polite">{{ n('cloudwarden', '%n item', '%n items', vault.filtered.length) }}</p>
			<ul v-if="vault.filtered.length" class="vault__items">
				<li v-for="i in vault.filtered" :key="i.id">
					<button type="button" class="item" :disabled="busy" :class="{ 'item--active': i.id === vault.selectedId }" :data-id="i.id"
						:aria-current="i.id === vault.selectedId ? 'true' : undefined" @click="open(i.id)">
						<span class="item__name">
							{{ i.name }}
							<template v-if="i.favorite"><span aria-hidden="true" class="item__fav"> ★</span><span class="sr-only"> {{ t('cloudwarden', 'Favorite') }}</span></template>
						</span>
						<span class="item__sub">{{ subtitle(i) }}</span>
					</button>
				</li>
			</ul>
			<NcEmptyContent v-else-if="vault.typeFilter === 'trash'" :name="t('cloudwarden', 'Trash is empty')" :description="t('cloudwarden', 'Items moved to the trash appear here.')" />
			<NcEmptyContent v-else-if="vault.items.length === 0" :name="t('cloudwarden', 'Vault is empty')" :description="t('cloudwarden', 'Use “New” to create the first item.')" />
			<NcEmptyContent v-else :name="t('cloudwarden', 'No items found')" :description="t('cloudwarden', 'Try another term or filter.')" />
		</section>

		<section class="vault__detail" :class="{ 'vault__detail--visible': vault.selected || editing }" :aria-label="t('cloudwarden', 'Item details')">

			<CipherForm v-if="editing" :key="editing.cipher?.id ?? `novo-${editing.newType}-${editing.seq}`" :cipher="editing.cipher" :new-type="editing.newType" :prefill="editing.prefill" @saved="onSaved" @cancel="cancelEditing" @saving="busy = $event" />
			<template v-else>
				<NcButton v-if="vault.selected" class="vault__back" variant="tertiary" :disabled="busy" @click="back">
					<template #icon><span aria-hidden="true">←</span></template>
					{{ t('cloudwarden', 'Back') }}
				</NcButton>
				<CipherDetail v-if="vault.selected" ref="detail" :key="JSON.stringify([vault.selected.id, vault.selected.revisionDate, vault.selected.reprompt])" :cipher="vault.selected" :busy="busy"
					@edit="editing = { cipher: vault.selected! }" @favorite="toggleFavorite" @trash="trash" @restore="restore" @delete="confirmDelete = true"
					@download="downloadAttachment" @add-attachment="addAttachment" @remove-attachment="askRemoveAttachment" />
				<NcEmptyContent v-else class="vault__placeholder" :name="t('cloudwarden', 'Select an item')" />
			</template>
		</section>

		<ConfirmDialog v-model:open="confirmDelete" :title="t('cloudwarden', 'Delete permanently?')"
			:message="t('cloudwarden', 'The item “{nome}” will be erased forever and cannot be recovered.', { nome: vault.selected?.name ?? '' })"
			:confirm-label="t('cloudwarden', 'Delete permanently')" @confirm="deleteForever" />
		<ConfirmDialog v-model:open="confirmAttachment" :title="t('cloudwarden', 'Remove the attachment?')"
			:message="t('cloudwarden', 'The attachment “{nome}” will be erased from the server forever.', { nome: attachmentTarget?.name ?? '' })"
			:confirm-label="t('cloudwarden', 'Remove attachment')" @confirm="removeAttachment" />
		<ConfirmDialog v-model:open="confirmFolder" :title="t('cloudwarden', 'Delete the folder?')"
			:message="t('cloudwarden', 'The folder “{nome}” will be deleted. The items inside it are not erased: they end up with no folder.', { nome: folderTarget?.name ?? '' })"
			:confirm-label="t('cloudwarden', 'Delete folder')" @confirm="deleteFolder" />
		<NameDialog v-model:open="nameOpen" :title="folderTarget ? t('cloudwarden', 'Rename folder') : t('cloudwarden', 'New folder')" :initial="folderTarget?.name" @save="saveFolder" />
		<QuickUnlockDialog v-if="quickOpen" @close="closeQuickDialog" @enabled="onQuickEnabled" />
		<GeneratorDialog v-if="generatorOpen" @close="closeGenerator" @create="createFromGenerator" />
	</div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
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
import GeneratorDialog from './GeneratorDialog.vue'
import NameDialog from './NameDialog.vue'
import QuickUnlockDialog from './QuickUnlockDialog.vue'
import { passkeySupported } from '../api/passkey'
import { hasUid } from '../api/quickUnlockStore'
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

const editing = ref<{ cipher?: DecryptedCipher; newType?: number; prefill?: { username?: string; password?: string }; seq?: number } | null>(null)
const generatorOpen = ref(false)
const optionsMenu = ref<{ $el: HTMLElement } | null>(null)
const focusOptions = () => optionsMenu.value?.$el.querySelector('button')?.focus()
let generated = 0 // recria o formulário mesmo que já haja um item novo aberto
const busy = ref(false)
const status = ref('')
const error = ref('')
const confirmDelete = ref(false)
const confirmFolder = ref(false)
const confirmAttachment = ref(false)
const attachmentTarget = ref<DecryptedAttachment | null>(null)
const nameOpen = ref(false)
const folderTarget = ref<{ id: string; name: string } | null>(null)

// Desbloqueio rápido: a opção só existe com contexto seguro, WebAuthn com PRF e um UID para isolar o registro.
const quickSupported = ref(false)
const quickEnabled = ref(false)
const quickOpen = ref(false)
onMounted(async () => {
	try {
		if (!hasUid() || !(await passkeySupported())) return
		quickEnabled.value = await session.hasQuickUnlock()
		quickSupported.value = true
	} catch { /* armazenamento indisponível: a opção não aparece */ }
})

async function toggleQuickUnlock() {
	if (!quickEnabled.value) { error.value = ''; status.value = ''; quickOpen.value = true; return }
	if (await run(() => session.disableQuickUnlock(), t('cloudwarden', 'Quick unlock disabled on this device.'))) quickEnabled.value = false
	await nextTick()
	focusOptions()
}
async function closeQuickDialog() {
	if (!quickOpen.value) return
	quickOpen.value = false
	await nextTick()
	focusOptions()
}
async function onQuickEnabled() {
	quickEnabled.value = true
	status.value = t('cloudwarden', 'Quick unlock enabled on this device.')
	await closeQuickDialog()
}

// Chaves SSH só aparecem no menu quando o cofre tem alguma (não é um tipo que se cria aqui).
const typeFilters = computed<{ id: TypeFilter; label: string }[]>(() => [
	{ id: 'all', label: t('cloudwarden', 'All items') },
	{ id: 'favorites', label: t('cloudwarden', 'Favorites') },
	{ id: 1, label: t('cloudwarden', 'Logins') },
	{ id: 2, label: t('cloudwarden', 'Notes') },
	{ id: 3, label: t('cloudwarden', 'Cards') },
	{ id: 4, label: t('cloudwarden', 'Identities') },
	...(vault.items.some((i) => i.type === 5) ? [{ id: 5 as TypeFilter, label: t('cloudwarden', 'SSH keys') }] : []),
	{ id: 'trash', label: t('cloudwarden', 'Trash') },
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
	return (i.login?.username || i.login?.uris[0] || ({ 2: t('cloudwarden', 'Note'), 3: t('cloudwarden', 'Card'), 4: t('cloudwarden', 'Identity'), 5: t('cloudwarden', 'SSH key') } as Record<number, string>)[i.type] || '') + org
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
		error.value = e instanceof VaultLockedError ? e.message : t('cloudwarden', 'Could not complete the operation. Please try again.')
		return false
	} finally {
		busy.value = false
	}
}

function startNew(type: number) { vault.selectedId = null; editing.value = { newType: type } }

async function closeGenerator() {
	if (!generatorOpen.value) return // o diálogo avisa ao começar a fechar e de novo ao terminar
	generatorOpen.value = false
	await nextTick()
	focusOptions()
}
async function createFromGenerator(value: string, field: 'username' | 'password') {
	generatorOpen.value = false
	// Ao desmontar, o diálogo devolve o foco ao botão num setTimeout; o formulário só abre depois, para ficar com o foco.
	await nextTick()
	await new Promise((resolve) => setTimeout(resolve))
	vault.selectedId = null
	editing.value = { newType: 1, prefill: { [field]: value }, seq: ++generated }
}

async function onSaved(c: DecryptedCipher) {
	editing.value = null
	vault.typeFilter = c.deletedDate === null && vault.typeFilter === 'trash' ? 'all' : vault.typeFilter
	vault.selectedId = c.id
	status.value = t('cloudwarden', 'Item “{nome}” saved.', { nome: c.name })
	await nextTick()
	detail.value?.focus?.()
}

async function toggleFavorite() {
	const c = vault.selected
	if (!c) return
	const d = draftFromCipher(c); d.favorite = !c.favorite
	await run(() => session.saveCipher(d, c.id), c.favorite ? t('cloudwarden', 'Removed from favorites.') : t('cloudwarden', 'Added to favorites.'))
}
async function trash() {
	const c = vault.selected
	if (!c) return
	if (await run(() => session.trashCipher(c.id), t('cloudwarden', 'Item moved to the trash.'))) await back()
}
async function restore() {
	const c = vault.selected
	if (!c) return
	if (await run(() => session.restoreCipher(c.id), t('cloudwarden', 'Item restored.'))) await back()
}
async function deleteForever() {
	const c = vault.selected
	if (!c?.deletedDate || c.unavailable) return
	if (await run(() => session.deleteCipherForever(c.id), t('cloudwarden', 'Item permanently deleted.'))) await back()
}

async function downloadAttachment(a: DecryptedAttachment) {
	const c = vault.selected
	if (!c) return
	await run(async () => {
		const f = await session.downloadAttachment(c.id, a.id)
		try { saveFile(f.name, f.data) } finally { f.data.fill(0) }
	}, t('cloudwarden', 'Attachment “{nome}” downloaded.', { nome: a.name }))
}
async function addAttachment(file: File) {
	const c = vault.selected
	if (!c) return
	if (file.size > MAX_ATTACHMENT_BYTES) {
		error.value = t('cloudwarden', 'The file is too large (25 MB maximum)')
		return
	}
	// O Vaultwarden muda a revisão do item ao anexar: o detalhe é recriado, então o foco volta ao título.
	if (await run(async () => session.addAttachment(c.id, file.name, new Uint8Array(await file.arrayBuffer())), t('cloudwarden', 'Attachment “{nome}” added.', { nome: file.name }))) {
		await nextTick()
		detail.value?.focus?.()
	}
}
function askRemoveAttachment(a: DecryptedAttachment) { attachmentTarget.value = a; confirmAttachment.value = true }
async function removeAttachment() {
	const c = vault.selected
	const a = attachmentTarget.value
	if (!c || !a) return
	if (await run(() => session.removeAttachment(c.id, a.id), t('cloudwarden', 'Attachment removed.'))) {
		await nextTick()
		detail.value?.focus?.()
	}
}

function openNewFolder() { folderTarget.value = null; nameOpen.value = true }
function openRename(f: { id: string; name: string }) { folderTarget.value = f; nameOpen.value = true }
function askDeleteFolder(f: { id: string; name: string }) { folderTarget.value = f; confirmFolder.value = true }
async function saveFolder(name: string) {
	await run(() => session.saveFolder(name, folderTarget.value?.id), folderTarget.value ? t('cloudwarden', 'Folder renamed.') : t('cloudwarden', 'Folder created.'))
}
async function deleteFolder() {
	const f = folderTarget.value
	if (f) await run(() => session.deleteFolder(f.id), t('cloudwarden', 'Folder deleted.'))
}
</script>

<style scoped>
.vault { display: grid; grid-template-columns: 220px minmax(240px, 340px) 1fr; height: 100%; min-height: 0; color: var(--color-main-text); }
.vault__feedback { grid-column: 1 / -1; padding-inline: 16px; }
.vault:has(.vault__feedback) { grid-template-rows: auto 1fr; }
.vault__sidebar { display: flex; flex-direction: column; min-height: 0; min-width: 0; border-inline-end: 1px solid var(--color-border); }
.vault__nav, .vault__list, .vault__detail { padding: 16px; overflow-y: auto; box-sizing: border-box; min-height: 0; }
.vault__nav { flex: 1; display: flex; flex-direction: column; gap: 4px; }
.vault__options { padding: 8px 16px; border-block-start: 1px solid var(--color-border); }
.vault__options :deep(.action-item), .vault__options :deep(.button-vue) { width: 100%; }
.vault__nav :deep(.button-vue) { width: 100%; }
.vault__nav :deep(.button-vue__wrapper) { justify-content: flex-start; }
.vault__nav :deep(.button-vue__text) { text-align: start; }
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
	.vault__sidebar { flex-direction: row; align-items: center; border-inline-end: 0; border-block-end: 1px solid var(--color-border); }
	.vault__nav { flex-direction: row; align-items: center; flex-wrap: nowrap; min-width: 0; overflow-x: auto; overflow-y: hidden; padding: 8px 16px; }
	.vault__nav :deep(.button-vue) { width: auto; flex-shrink: 0; }
	.vault__nav > * { flex-shrink: 0; }
	.vault__options { flex-shrink: 0; padding: 8px; border-block-start: 0; border-inline-start: 1px solid var(--color-border); }
	.vault__nav-title { margin: 0 0 0 8px; padding: 0; }
	.vault__list { border-inline-end: 0; }
	.vault__list--hidden { display: none; }
	.vault__detail { display: none; }
	.vault__detail--visible { display: flex; }
	.vault__detail .vault__back { display: inline-flex; }
}
</style>
