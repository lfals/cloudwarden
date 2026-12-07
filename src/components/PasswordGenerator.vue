<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<section class="gen" :aria-label="t('cloudwarden', 'Password generator')">
		<div class="gen__modes" role="group" :aria-label="t('cloudwarden', 'Type')">
			<NcButton :variant="mode === 'password' ? 'secondary' : 'tertiary'" :aria-pressed="mode === 'password'" @click="setMode('password')">{{ t('cloudwarden', 'Password') }}</NcButton>
			<NcButton :variant="mode === 'phrase' ? 'secondary' : 'tertiary'" :aria-pressed="mode === 'phrase'" @click="setMode('phrase')">{{ t('cloudwarden', 'Passphrase') }}</NcButton>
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
		<div v-else class="gen__opts">
			<label class="gen__num">{{ t('cloudwarden', 'Words') }}
				<input v-model.number="ph.words" type="number" :min="PASSPHRASE_WORDS.min" :max="PASSPHRASE_WORDS.max">
			</label>
			<label class="gen__num">{{ t('cloudwarden', 'Separator') }}
				<input v-model="ph.separator" type="text" maxlength="3">
			</label>
			<NcCheckboxRadioSwitch v-model="ph.capitalize">{{ t('cloudwarden', 'Capitalize first letter') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="ph.includeNumber">{{ t('cloudwarden', 'Include a number') }}</NcCheckboxRadioSwitch>
		</div>

		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		<template v-else>
			<output class="gen__preview" aria-live="off">{{ preview }}</output>
			<p class="gen__bits">{{ t('cloudwarden', 'Approximate strength: {bits} bits', { bits }) }}</p>
		</template>

		<div class="gen__actions">
			<NcButton variant="secondary" @click="regenerate">{{ t('cloudwarden', 'Generate another') }}</NcButton>
			<NcButton variant="primary" :disabled="!!error || !preview" @click="$emit('use', preview)">{{ t('cloudwarden', 'Use this') }}</NcButton>
		</div>
	</section>
</template>

<script setup lang="ts">
import { watch, reactive, ref } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import {
	DEFAULT_PASSPHRASE_OPTIONS, DEFAULT_PASSWORD_OPTIONS, PASSPHRASE_WORDS, PASSWORD_LENGTH,
	generatePassphrase, generatePassword, passphraseEntropyBits, passwordEntropyBits,
} from '../crypto/generator'

defineEmits<{ use: [value: string] }>()

const mode = ref<'password' | 'phrase'>('password')
const pw = reactive({ ...DEFAULT_PASSWORD_OPTIONS })
const ph = reactive({ ...DEFAULT_PASSPHRASE_OPTIONS })
const preview = ref('')
const bits = ref(0)
const error = ref('')

function regenerate() {
	error.value = ''
	try {
		if (mode.value === 'password') {
			preview.value = generatePassword({ ...pw })
			bits.value = passwordEntropyBits({ ...pw })
		} else {
			preview.value = generatePassphrase({ ...ph })
			bits.value = passphraseEntropyBits(Math.trunc(ph.words))
		}
	} catch (e) {
		preview.value = ''
		error.value = e instanceof Error ? e.message : t('cloudwarden', 'Could not generate.')
	}
}
function setMode(m: 'password' | 'phrase') { mode.value = m }
watch([mode, pw, ph], regenerate, { immediate: true, deep: true, flush: 'sync' })
</script>

<style scoped>
.gen { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--color-border); border-radius: var(--border-radius-large); background: var(--color-background-hover); }
.gen__modes { display: flex; gap: 4px; }
.gen__opts { display: flex; flex-direction: column; gap: 2px; }
.gen__num { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.gen__num input { width: 110px; }
.gen__preview { display: block; padding: 8px 12px; font-family: var(--font-monospace, monospace); overflow-wrap: anywhere; background: var(--color-main-background); border-radius: var(--border-radius-element, 8px); user-select: all; }
.gen__bits { margin: 0; color: var(--color-text-maxcontrast); font-size: 13px; }
.gen__actions { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
