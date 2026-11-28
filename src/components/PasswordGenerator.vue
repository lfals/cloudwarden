<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<section class="gen" :aria-label="t('cloudwarden', 'Gerador de senha')">
		<div class="gen__modes" role="group" :aria-label="t('cloudwarden', 'Tipo')">
			<NcButton :variant="mode === 'password' ? 'secondary' : 'tertiary'" :aria-pressed="mode === 'password'" @click="setMode('password')">{{ t('cloudwarden', 'Senha') }}</NcButton>
			<NcButton :variant="mode === 'phrase' ? 'secondary' : 'tertiary'" :aria-pressed="mode === 'phrase'" @click="setMode('phrase')">{{ t('cloudwarden', 'Frase') }}</NcButton>
		</div>

		<div v-if="mode === 'password'" class="gen__opts">
			<label class="gen__num">{{ t('cloudwarden', 'Tamanho') }}
				<input v-model.number="pw.length" type="number" :min="PASSWORD_LENGTH.min" :max="PASSWORD_LENGTH.max">
			</label>
			<NcCheckboxRadioSwitch v-model="pw.lower">{{ t('cloudwarden', 'Minúsculas (a-z)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.upper">{{ t('cloudwarden', 'Maiúsculas (A-Z)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.digits">{{ t('cloudwarden', 'Números (0-9)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.symbols">{{ t('cloudwarden', 'Símbolos (!@#…)') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="pw.avoidAmbiguous">{{ t('cloudwarden', 'Evitar caracteres ambíguos (O/0, l/1)') }}</NcCheckboxRadioSwitch>
		</div>
		<div v-else class="gen__opts">
			<label class="gen__num">{{ t('cloudwarden', 'Palavras') }}
				<input v-model.number="ph.words" type="number" :min="PASSPHRASE_WORDS.min" :max="PASSPHRASE_WORDS.max">
			</label>
			<label class="gen__num">{{ t('cloudwarden', 'Separador') }}
				<input v-model="ph.separator" type="text" maxlength="3">
			</label>
			<NcCheckboxRadioSwitch v-model="ph.capitalize">{{ t('cloudwarden', 'Primeira letra maiúscula') }}</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch v-model="ph.includeNumber">{{ t('cloudwarden', 'Incluir um número') }}</NcCheckboxRadioSwitch>
		</div>

		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		<template v-else>
			<output class="gen__preview" aria-live="off">{{ preview }}</output>
			<p class="gen__bits">{{ t('cloudwarden', 'Força aproximada: {bits} bits', { bits }) }}</p>
		</template>

		<div class="gen__actions">
			<NcButton variant="secondary" @click="regenerate">{{ t('cloudwarden', 'Gerar outra') }}</NcButton>
			<NcButton variant="primary" :disabled="!!error || !preview" @click="$emit('use', preview)">{{ t('cloudwarden', 'Usar esta') }}</NcButton>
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
		error.value = e instanceof Error ? e.message : t('cloudwarden', 'Não foi possível gerar.')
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
