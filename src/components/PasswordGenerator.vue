<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<section class="gen" :aria-label="t('cloudwarden', 'Generator')" @keydown.enter="keepEnter">
		<div class="gen__modes" role="group" :aria-label="t('cloudwarden', 'Type')">
			<NcButton :variant="mode === 'password' ? 'secondary' : 'tertiary'" :aria-pressed="mode === 'password'" @click="setMode('password')">{{ t('cloudwarden', 'Password') }}</NcButton>
			<NcButton :variant="mode === 'phrase' ? 'secondary' : 'tertiary'" :aria-pressed="mode === 'phrase'" @click="setMode('phrase')">{{ t('cloudwarden', 'Passphrase') }}</NcButton>
			<NcButton :variant="mode === 'username' ? 'secondary' : 'tertiary'" :aria-pressed="mode === 'username'" @click="setMode('username')">{{ t('cloudwarden', 'Username/Email') }}</NcButton>
		</div>

		<div v-if="mode === 'password'" class="gen__opts">
			<label class="gen__num">{{ t('cloudwarden', 'Length') }}
				<input v-model.number="pw.length" type="number" :min="PASSWORD_LENGTH.min" :max="PASSWORD_LENGTH.max">
			</label>
			<NcCheckboxRadioSwitch v-model="pw.lower">{{ t('cloudwarden', 'Lowercase (a-z)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.upper">{{ t('cloudwarden', 'Uppercase (A-Z)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.digits">{{ t('cloudwarden', 'Numbers (0-9)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.symbols">{{ t('cloudwarden', 'Symbols (!@#…)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.avoidAmbiguous">{{ t('cloudwarden', 'Avoid ambiguous characters (O/0, l/1)') }}</NcCheckboxRadioSwitch>
		</div>
		<div v-else-if="mode === 'phrase'" class="gen__opts">
			<label class="gen__num">{{ t('cloudwarden', 'Words') }}
				<input v-model.number="ph.words" type="number" :min="PASSPHRASE_WORDS.min" :max="PASSPHRASE_WORDS.max">
			</label>
			<label class="gen__num">{{ t('cloudwarden', 'Separator') }}
				<input v-model="ph.separator" type="text" maxlength="3">
			</label>
			<NcCheckboxRadioSwitch v-model="ph.capitalize">{{ t('cloudwarden', 'Capitalize first letter') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="ph.includeNumber">{{ t('cloudwarden', 'Include a number') }}</NcCheckboxRadioSwitch>
		</div>
		<div v-else class="gen__opts gen__opts--spaced">
			<label class="gen__field">{{ t('cloudwarden', 'Format') }}
				<select v-model="un.kind">
					<option value="subaddress">{{ t('cloudwarden', 'Plus-addressed email') }}</option>
					<option value="catchall">{{ t('cloudwarden', 'Catch-all email') }}</option>
					<option value="words">{{ t('cloudwarden', 'Random username') }}</option>
				</select>
			</label>
			<label v-if="un.kind === 'subaddress'" class="gen__field">{{ t('cloudwarden', 'Base email') }}
				<input v-model="un.baseEmail" type="text" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false">
			</label>
			<label v-if="un.kind === 'catchall'" class="gen__field">{{ t('cloudwarden', 'Domain') }}
				<input v-model="un.domain" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false">
			</label>
			<label v-if="un.kind !== 'words'" class="gen__num">{{ t('cloudwarden', 'Random part length') }}
				<input v-model.number="un.length" type="number" :min="USERNAME_RANDOM_LENGTH.min" :max="USERNAME_RANDOM_LENGTH.max">
			</label>
			<template v-else>
				<label class="gen__num">{{ t('cloudwarden', 'Separator') }}
					<input v-model="un.separator" type="text" maxlength="3" autocomplete="off">
				</label>
				<NcCheckboxRadioSwitch v-model="un.capitalize">{{ t('cloudwarden', 'Capitalize first letter') }}</NcCheckboxRadioSwitch>
			</template>
		</div>

		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		<p v-else-if="missing" class="gen__bits">{{ missing }}</p>
		<template v-else>
			<output class="gen__preview" aria-live="off" @copy.prevent.stop="copy">{{ preview }}</output>
			<p v-if="mode !== 'username'" class="gen__bits">{{ t('cloudwarden', 'Approximate strength: {bits} bits', { bits }) }}</p>
		</template>

		<div class="gen__actions">
			<NcButton variant="secondary" :disabled="!preview" @click="regenerate">{{ t('cloudwarden', 'Generate another') }}</NcButton>
			<NcButton variant="secondary" :disabled="!preview" @click="copy">
				<span aria-hidden="true">{{ copied ? t('cloudwarden', 'Copied') : t('cloudwarden', 'Copy') }}</span>
				<span class="gen__sr">{{ t('cloudwarden', 'Copy') }}</span>
			</NcButton>
			<NcButton variant="primary" :disabled="!preview" @click="$emit('use', preview, target)">{{ useLabel ?? (target === 'username' ? t('cloudwarden', 'Use as username') : t('cloudwarden', 'Use as password')) }}</NcButton>
		</div>
		<!-- O sucesso já aparece no botão; a falha precisa ficar visível. -->
		<span :class="copied || !status ? 'gen__sr' : 'gen__bits'" role="status">{{ status }}</span>
	</section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch, reactive, ref } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import {
	DEFAULT_PASSPHRASE_OPTIONS, DEFAULT_PASSWORD_OPTIONS, DEFAULT_USERNAME_OPTIONS, PASSPHRASE_WORDS, PASSWORD_LENGTH, USERNAME_RANDOM_LENGTH,
	generatePassphrase, generatePassword, generateUsername, passphraseEntropyBits, passwordEntropyBits,
} from '../crypto/generator'
import { copySecret } from '../clipboard'
import { useSession } from '../stores/session'

type Mode = 'password' | 'phrase' | 'username'

const props = defineProps<{ initialMode?: Mode; useLabel?: string }>()
defineEmits<{ use: [value: string, target: 'username' | 'password'] }>()

const mode = ref<Mode>(props.initialMode ?? 'password')
/** Campo do item que recebe o valor gerado. */
const target = computed(() => (mode.value === 'username' ? 'username' : 'password'))
// O e-mail do login é a sugestão de base; nada daqui é persistido.
const un = reactive({ ...DEFAULT_USERNAME_OPTIONS, baseEmail: useSession().accountEmail() })
/** Pede o dado que falta, sem tratar um campo ainda vazio como erro. */
const missing = ref('')
const copied = ref(false)
const status = ref('')
let copiedTimer: ReturnType<typeof setTimeout> | undefined
const pw = reactive({ ...DEFAULT_PASSWORD_OPTIONS })
const ph = reactive({ ...DEFAULT_PASSPHRASE_OPTIONS })
const preview = ref('')
const bits = ref(0)
const error = ref('')

function resetCopied() {
	clearTimeout(copiedTimer)
	copied.value = false
	status.value = ''
}

function regenerate() {
	resetCopied()
	error.value = ''
	missing.value = ''
	if (mode.value === 'username' && ((un.kind === 'subaddress' && !un.baseEmail) || (un.kind === 'catchall' && !un.domain))) {
		preview.value = ''
		missing.value = un.kind === 'subaddress' ? t('cloudwarden', 'Enter the base email to generate.') : t('cloudwarden', 'Enter your domain to generate.')
		return
	}
	try {
		if (mode.value === 'password') {
			preview.value = generatePassword({ ...pw })
			bits.value = passwordEntropyBits({ ...pw })
		} else if (mode.value === 'phrase') {
			preview.value = generatePassphrase({ ...ph })
			bits.value = passphraseEntropyBits(Math.trunc(ph.words))
		} else {
			preview.value = generateUsername({ ...un })
		}
	} catch (e) {
		preview.value = ''
		error.value = e instanceof Error ? e.message : t('cloudwarden', 'Could not generate.')
	}
}
function setMode(m: Mode) { mode.value = m }
async function copy() {
	const value = preview.value
	try {
		await copySecret(value)
		if (value !== preview.value) return
		resetCopied()
		copied.value = true
		status.value = t('cloudwarden', 'Copied')
		copiedTimer = setTimeout(resetCopied, 2000)
	} catch {
		resetCopied()
		status.value = t('cloudwarden', 'Could not copy')
	}
}
/** Enter num campo do gerador não pode enviar o formulário do item em volta dele. */
function keepEnter(e: KeyboardEvent) {
	if (e.target instanceof HTMLInputElement) e.preventDefault()
}
watch([mode, pw, ph, un], regenerate, { immediate: true, deep: true, flush: 'sync' })
onBeforeUnmount(() => { resetCopied(); preview.value = '' })
</script>

<style scoped>
.gen { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--color-border); border-radius: var(--border-radius-large); background: var(--color-background-hover); }
.gen__modes { display: flex; gap: 4px; flex-wrap: wrap; }
.gen__opts { display: flex; flex-direction: column; gap: 2px; }
.gen__num { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.gen__num input { width: 110px; flex-shrink: 0; }
.gen__opts--spaced { gap: 8px; }
.gen__field { display: flex; flex-direction: column; gap: 4px; }
.gen__field input, .gen__field select { width: 100%; margin: 0; }
.gen__sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.gen__preview { display: block; padding: 8px 12px; font-family: var(--font-monospace, monospace); overflow-wrap: anywhere; background: var(--color-main-background); border-radius: var(--border-radius-element, 8px); user-select: all; }
.gen__bits { margin: 0; color: var(--color-text-maxcontrast); font-size: 13px; }
.gen__actions { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
