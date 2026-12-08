<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<form class="form" :aria-busy="busy" novalidate @submit.prevent="submit">
		<h2 ref="heading" tabindex="-1">{{ title }}</h2>

		<NcTextField v-model="d.name" :label="t('cloudwarden', 'Name')" required :disabled="busy" :error="touched && !d.name.trim()" :helper-text="touched && !d.name.trim() ? t('cloudwarden', 'Enter a name.') : ''" />

		<template v-if="d.type === 1 && d.login">
			<div class="form__pw">
				<NcTextField ref="usernameField" v-model="d.login.username" :label="t('cloudwarden', 'Username')" autocomplete="off" spellcheck="false" :disabled="busy" />
				<NcButton variant="secondary" :aria-label="t('cloudwarden', 'Generate username')" :aria-expanded="gen === 'username'" :disabled="busy" @click="toggleGen('username')">{{ t('cloudwarden', 'Generate') }}</NcButton>
			</div>
			<PasswordGenerator v-if="gen === 'username' && !busy" class="gen--boxed" initial-mode="username" @use="useGenerated" />
			<div class="form__pw">
				<NcPasswordField ref="passwordField" v-model="d.login.password" :label="t('cloudwarden', 'Password')" autocomplete="new-password" :disabled="busy" />
				<NcButton variant="secondary" :aria-label="t('cloudwarden', 'Generate password')" :aria-expanded="gen === 'password'" :disabled="busy" @click="toggleGen('password')">{{ t('cloudwarden', 'Generate') }}</NcButton>
			</div>
			<PasswordGenerator v-if="gen === 'password' && !busy" class="gen--boxed" @use="useGenerated" />
			<NcPasswordField v-model="d.login.totp" :label="t('cloudwarden', 'Authenticator key (TOTP)')" autocomplete="off" spellcheck="false" :disabled="busy" :error="totpInvalid" :helper-text="totpInvalid ? t('cloudwarden', 'Invalid key. Use the base32 secret or an otpauth:// URI.') : ''" />
			<fieldset class="form__group">
				<legend>{{ t('cloudwarden', 'Addresses (URLs)') }}</legend>
				<div v-for="(_, i) in d.login.uris" :key="i" class="form__row">
					<NcTextField v-model="d.login.uris[i]" :label="t('cloudwarden', 'Address {n}', { n: i + 1 })" type="url" autocomplete="off" spellcheck="false" :disabled="busy" />
					<NcButton variant="tertiary" :aria-label="t('cloudwarden', 'Remove address {n}', { n: i + 1 })" :disabled="busy" @click="removeUri(i)">{{ t('cloudwarden', 'Remove') }}</NcButton>
				</div>
				<NcButton variant="tertiary" :disabled="busy" @click="d.login.uris.push('')">{{ t('cloudwarden', 'Add address') }}</NcButton>
			</fieldset>
		</template>

		<template v-else-if="d.type === 3 && d.card">
			<NcTextField v-for="k in CARD_KEYS" :key="k" v-model="d.card[k]" :label="cardLabels()[k]" :type="k === 'number' || k === 'code' ? 'password' : 'text'" autocomplete="off" spellcheck="false" :disabled="busy" />
		</template>

		<template v-else-if="d.type === 4 && d.identity">
			<NcTextField v-for="k in IDENTITY_KEYS" :key="k" v-model="d.identity[k]" :label="identityLabels()[k]" autocomplete="off" spellcheck="false" :disabled="busy" />
		</template>

		<label class="form__select">{{ t('cloudwarden', 'Folder') }}
			<select v-model="folder" :disabled="busy">
				<option value="">{{ t('cloudwarden', 'No folder') }}</option>
				<option v-for="f in vault.folders" :key="f.id" :value="f.id">{{ f.name }}</option>
			</select>
		</label>
		<NcCheckboxRadioSwitch v-model="d.favorite" :disabled="busy">{{ t('cloudwarden', 'Favorite') }}</NcCheckboxRadioSwitch>

		<NcTextArea v-model="d.notes" :label="t('cloudwarden', 'Notes')" :rows="d.type === 2 ? 8 : 4" :disabled="busy" />

		<fieldset class="form__group">
			<legend>{{ t('cloudwarden', 'Custom fields') }}</legend>
			<div v-for="(f, i) in d.fields" :key="i" class="form__field">
				<template v-if="f.type === 2 || f.type === 3">
					<p class="form__kept">{{ t('cloudwarden', 'Special field “{name}” kept as is.', { name: f.name || t('cloudwarden', 'unnamed') }) }}</p>
				</template>
				<template v-else>
					<NcTextField v-model="f.name" :label="t('cloudwarden', 'Field {n} name', { n: i + 1 })" autocomplete="off" :disabled="busy" />
					<NcTextField v-model="f.value" :label="t('cloudwarden', 'Field {n} value', { n: i + 1 })" :type="f.hidden ? 'password' : 'text'" autocomplete="off" :disabled="busy" />
					<NcCheckboxRadioSwitch v-model="f.hidden" :disabled="busy">{{ t('cloudwarden', 'Hide value') }}</NcCheckboxRadioSwitch>
				</template>
				<NcButton variant="tertiary" :aria-label="t('cloudwarden', 'Remove field {n}', { n: i + 1 })" :disabled="busy" @click="d.fields.splice(i, 1)">{{ t('cloudwarden', 'Remove') }}</NcButton>
			</div>
			<NcButton variant="tertiary" :disabled="busy" @click="d.fields.push({ name: '', value: '', hidden: false, type: 0, rawIndex: null })">{{ t('cloudwarden', 'Add field') }}</NcButton>
		</fieldset>

		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>

		<div class="form__actions">
			<NcButton type="submit" variant="primary" :disabled="busy || stale">
				<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
				{{ busy ? t('cloudwarden', 'Saving…') : t('cloudwarden', 'Save') }}
			</NcButton>
			<NcButton variant="tertiary" :disabled="busy" @click="$emit('cancel')">{{ t('cloudwarden', 'Cancel') }}</NcButton>
		</div>
	</form>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import NcTextArea from '@nextcloud/vue/components/NcTextArea'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import PasswordGenerator from './PasswordGenerator.vue'
import { CARD_KEYS, IDENTITY_KEYS, cardLabels, identityLabels, typeName } from './labels'
import { StaleItemError, VaultLockedError } from '../api/errors'
import { draftFromCipher, type CipherDraft, type DecryptedCipher } from '../crypto/cipher'
import { parseTotp } from '../crypto/totp'
import { useSession } from '../stores/session'
import { useVault } from '../stores/vault'

const props = defineProps<{ cipher?: DecryptedCipher; newType?: number; prefill?: { username?: string; password?: string } }>()
const emit = defineEmits<{ saved: [c: DecryptedCipher]; cancel: []; saving: [busy: boolean] }>()

const session = useSession()
const vault = useVault()

function emptyDraft(type: number): CipherDraft {
	return {
		type, name: '', notes: '', favorite: false, folderId: vault.folderFilter, fields: [],
		login: type === 1 ? { username: '', password: '', totp: '', uris: [''] } : undefined,
		card: type === 3 ? Object.fromEntries(CARD_KEYS.map((k) => [k, ''])) : undefined,
		identity: type === 4 ? Object.fromEntries(IDENTITY_KEYS.map((k) => [k, ''])) : undefined,
	}
}

const d = reactive<CipherDraft>(props.cipher ? draftFromCipher(props.cipher) : emptyDraft(props.newType ?? 1))
if (d.login && d.login.uris.length === 0) d.login.uris.push('')
// Item novo criado a partir do gerador avulso.
if (d.login && !props.cipher) Object.assign(d.login, props.prefill)
// Garante todas as chaves conhecidas de cartão/identidade (itens antigos podem não ter todas).
if (d.card) for (const k of CARD_KEYS) d.card[k] ??= ''
if (d.identity) for (const k of IDENTITY_KEYS) d.identity[k] ??= ''

const folder = computed({ get: () => d.folderId ?? '', set: (v: string) => { d.folderId = v || null } })
const title = computed(() => (props.cipher ? t('cloudwarden', 'Edit {tipo}', { tipo: typeName(d.type).toLowerCase() }) : t('cloudwarden', 'New item: {tipo}', { tipo: typeName(d.type).toLowerCase() })))
const busy = ref(false)
const error = ref('')
const stale = ref(false)
const touched = ref(false)
/** Campo cujo botão "Gerar" abriu o gerador. */
const gen = ref<'username' | 'password' | null>(null)
const usernameField = ref<{ focus?: () => void } | null>(null)
const passwordField = ref<{ focus?: () => void } | null>(null)
const heading = ref<HTMLElement | null>(null)

const totpInvalid = computed(() => {
	const v = d.login?.totp.trim()
	if (!v) return false
	const p = parseTotp(v)
	return !p.ok && p.reason === 'invalid'
})

onMounted(() => { void nextTick(() => heading.value?.focus()) })

function removeUri(index: number) {
	d.login?.uris.splice(index, 1)
	d.login?.uriRawIndexes?.splice(index, 1)
}

function toggleGen(field: 'username' | 'password') {
	gen.value = gen.value === field ? null : field
}

// O modo escolhido no gerador decide o campo, mesmo que ele tenha sido aberto pelo outro.
async function useGenerated(value: string, field: 'username' | 'password') {
	if (d.login) d.login[field] = value
	gen.value = null
	// O botão acionado some junto com o gerador: o foco vai para o campo preenchido.
	await nextTick()
	;(field === 'username' ? usernameField : passwordField).value?.focus?.()
}

async function submit() {
	if (busy.value || stale.value) return
	touched.value = true
	if (!d.name.trim() || totpInvalid.value) return
	busy.value = true
	emit('saving', true)
	error.value = ''
	try {
		const draft: CipherDraft = JSON.parse(JSON.stringify(d))
		draft.name = draft.name.trim()
		const saved = await session.saveCipher(draft, props.cipher?.id)
		emit('saved', saved)
	} catch (e) {
		stale.value = e instanceof StaleItemError
		error.value = stale.value
			? t('cloudwarden', 'This item was changed elsewhere. Cancel to open the current version and reapply your changes.')
			: e instanceof VaultLockedError ? e.message
			: t('cloudwarden', 'Could not save. Please try again.')
	} finally {
		busy.value = false
		emit('saving', false)
	}
}
</script>

<style scoped>
.form { display: flex; flex-direction: column; gap: 12px; max-width: 640px; }
.form h2 { margin: 0; font-size: 22px; }
.form h2:focus { outline: none; }
.form__pw { display: flex; gap: 8px; align-items: flex-end; }
.form__pw > :first-child { flex: 1; }
.form__group { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.form__group legend { font-weight: 600; padding: 0; margin-bottom: 4px; }
.form__row { display: flex; gap: 8px; align-items: flex-end; }
.form__row > :first-child { flex: 1; }
.form__field { display: flex; flex-direction: column; gap: 6px; padding: 8px 0; border-bottom: 1px solid var(--color-border); }
.form__kept { margin: 0; color: var(--color-text-maxcontrast); }
.form__select { display: flex; flex-direction: column; gap: 4px; }
.form__actions { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
