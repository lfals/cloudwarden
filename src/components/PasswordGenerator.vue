<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<section class="gen" :aria-label="t('cloudwarden', 'Generator')" @keydown.enter="keepEnter">
		<div class="gen__modes" role="group" :aria-label="t('cloudwarden', 'Type')">
			<button v-for="m in modes" :key="m.id" type="button" class="gen__mode" :aria-pressed="mode === m.id" @click="setMode(m.id)">{{ m.label }}</button>
		</div>

		<div class="gen__card gen__value">
			<!-- Dígitos e símbolos ganham cor; o texto continua sendo um só para copiar e para o leitor de tela. -->
			<output v-if="preview" class="gen__preview" aria-live="off" @copy.prevent.stop="copy"><span v-for="(part, i) in parts" :key="i" :class="part.kind && `gen__${part.kind}`">{{ part.text }}</span></output>
			<span v-else class="gen__preview" />
			<NcButton variant="tertiary" :disabled="!preview" :aria-label="t('cloudwarden', 'Generate another')" :title="t('cloudwarden', 'Generate another')" @click="regenerate">
				<template #icon><NcIconSvgWrapper :path="ICON_REFRESH" /></template>
			</NcButton>
			<NcButton variant="tertiary" :disabled="!preview" :aria-label="t('cloudwarden', 'Copy')" :title="t('cloudwarden', 'Copy')" @click="copy">
				<template #icon><NcIconSvgWrapper :path="status === copiedText ? ICON_CHECK : ICON_COPY" /></template>
			</NcButton>
		</div>
		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		<p v-else-if="missing" class="gen__hint">{{ missing }}</p>
		<!-- A linha tem altura fixa: o aviso de cópia não empurra as opções nem o botão. -->
		<div :class="(error || missing) && !status ? 'gen__sr' : 'gen__meta gen__hint'">
			<span v-if="preview && mode !== 'username'">{{ t('cloudwarden', 'Approximate strength: {bits} bits', { bits }) }}</span>
			<span class="gen__status" role="status">{{ status }}</span>
		</div>

		<h3 class="gen__title">{{ t('cloudwarden', 'Options') }}</h3>

		<template v-if="mode === 'password'">
			<div class="gen__card">
				<label class="gen__field">{{ t('cloudwarden', 'Length') }}
					<input v-model.number="pw.length" type="number" :min="PASSWORD_LENGTH.min" :max="PASSWORD_LENGTH.max" :aria-describedby="`${id}-length`">
				</label>
				<p :id="`${id}-length`" class="gen__hint">{{ t('cloudwarden', 'Value must be between {min} and {max}.', PASSWORD_LENGTH) }}</p>
			</div>
			<div class="gen__card">
				<fieldset class="gen__include">
					<legend>{{ t('cloudwarden', 'Include') }}</legend>
					<NcCheckboxRadioSwitch v-model="pw.upper"><span class="gen__sr">{{ t('cloudwarden', 'Uppercase') }} </span>A-Z</NcCheckboxRadioSwitch>
					<NcCheckboxRadioSwitch v-model="pw.lower"><span class="gen__sr">{{ t('cloudwarden', 'Lowercase') }} </span>a-z</NcCheckboxRadioSwitch>
					<NcCheckboxRadioSwitch v-model="pw.digits"><span class="gen__sr">{{ t('cloudwarden', 'Numbers') }} </span>0-9</NcCheckboxRadioSwitch>
					<NcCheckboxRadioSwitch v-model="pw.symbols"><span class="gen__sr">{{ t('cloudwarden', 'Symbols') }} </span>!@#…</NcCheckboxRadioSwitch>
				</fieldset>
				<div class="gen__mins">
					<div class="gen__min">
						<label class="gen__field">{{ t('cloudwarden', 'Minimum numbers') }}
							<input v-model.number="pw.minDigits" type="number" :min="PASSWORD_MINIMUM.min" :max="PASSWORD_MINIMUM.max" :disabled="!pw.digits" :aria-invalid="pw.digits && !validMinimum(pw.minDigits!)" :aria-describedby="pw.digits && !validMinimum(pw.minDigits!) ? `${id}-digits` : undefined">
						</label>
						<p v-if="pw.digits && !validMinimum(pw.minDigits!)" :id="`${id}-digits`" class="gen__hint">{{ t('cloudwarden', 'Enter a whole number between {min} and {max}.', PASSWORD_MINIMUM) }}</p>
					</div>
					<div class="gen__min">
						<label class="gen__field">{{ t('cloudwarden', 'Minimum special characters') }}
							<input v-model.number="pw.minSymbols" type="number" :min="PASSWORD_MINIMUM.min" :max="PASSWORD_MINIMUM.max" :disabled="!pw.symbols" :aria-invalid="pw.symbols && !validMinimum(pw.minSymbols!)" :aria-describedby="pw.symbols && !validMinimum(pw.minSymbols!) ? `${id}-symbols` : undefined">
						</label>
						<p v-if="pw.symbols && !validMinimum(pw.minSymbols!)" :id="`${id}-symbols`" class="gen__hint">{{ t('cloudwarden', 'Enter a whole number between {min} and {max}.', PASSWORD_MINIMUM) }}</p>
					</div>
				</div>
				<NcCheckboxRadioSwitch v-model="pw.avoidAmbiguous">{{ t('cloudwarden', 'Avoid ambiguous characters') }}</NcCheckboxRadioSwitch>
			</div>
		</template>
		<template v-else-if="mode === 'phrase'">
			<div class="gen__card">
				<label class="gen__field">{{ t('cloudwarden', 'Words') }}
					<input v-model.number="ph.words" type="number" :min="PASSPHRASE_WORDS.min" :max="PASSPHRASE_WORDS.max" :aria-describedby="`${id}-words`">
				</label>
				<p :id="`${id}-words`" class="gen__hint">{{ t('cloudwarden', 'Value must be between {min} and {max}.', PASSPHRASE_WORDS) }}</p>
			</div>
			<div class="gen__card">
				<label class="gen__field">{{ t('cloudwarden', 'Separator') }}
					<input v-model="ph.separator" type="text" maxlength="3">
				</label>
				<NcCheckboxRadioSwitch v-model="ph.capitalize">{{ t('cloudwarden', 'Capitalize first letter') }}</NcCheckboxRadioSwitch>
				<NcCheckboxRadioSwitch v-model="ph.includeNumber">{{ t('cloudwarden', 'Include a number') }}</NcCheckboxRadioSwitch>
			</div>
		</template>
		<div v-else class="gen__card">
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
			<label v-if="un.kind !== 'words'" class="gen__field">{{ t('cloudwarden', 'Random part length') }}
				<input v-model.number="un.length" type="number" :min="USERNAME_RANDOM_LENGTH.min" :max="USERNAME_RANDOM_LENGTH.max">
			</label>
			<template v-else>
				<label class="gen__field">{{ t('cloudwarden', 'Separator') }}
					<input v-model="un.separator" type="text" maxlength="3" autocomplete="off">
				</label>
				<NcCheckboxRadioSwitch v-model="un.capitalize">{{ t('cloudwarden', 'Capitalize first letter') }}</NcCheckboxRadioSwitch>
			</template>
		</div>

		<NcButton variant="primary" wide :disabled="!preview" @click="$emit('use', preview, target)">{{ useLabel ?? (target === 'username' ? t('cloudwarden', 'Use as username') : t('cloudwarden', 'Use as password')) }}</NcButton>
	</section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch, reactive, ref, useId } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcIconSvgWrapper from '@nextcloud/vue/components/NcIconSvgWrapper'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import {
	DEFAULT_PASSPHRASE_OPTIONS, DEFAULT_PASSWORD_OPTIONS, DEFAULT_USERNAME_OPTIONS, PASSPHRASE_WORDS, PASSWORD_LENGTH, PASSWORD_MINIMUM, USERNAME_RANDOM_LENGTH, validMinimum,
	generatePassphrase, generatePassword, generateUsername, passphraseEntropyBits, passwordEntropyBits,
} from '../crypto/generator'
import { copySecret } from '../clipboard'
import { useSession } from '../stores/session'

type Mode = 'password' | 'phrase' | 'username'

const props = defineProps<{ initialMode?: Mode; useLabel?: string }>()
defineEmits<{ use: [value: string, target: 'username' | 'password'] }>()

// Ícones do Material Design Icons (Apache-2.0).
const ICON_REFRESH = 'M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z'
const ICON_COPY = 'M19,21H8V7H19M19,5H8A2,2 0 0,0 6,7V21A2,2 0 0,0 8,23H19A2,2 0 0,0 21,21V7A2,2 0 0,0 19,5M16,1H4A2,2 0 0,0 2,3V17H4V3H16V1Z'
const ICON_CHECK = 'M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z'

const id = useId()
const modes: { id: Mode; label: string }[] = [
	{ id: 'password', label: t('cloudwarden', 'Password') },
	{ id: 'phrase', label: t('cloudwarden', 'Passphrase') },
	{ id: 'username', label: t('cloudwarden', 'User name') },
]
const copiedText = t('cloudwarden', 'Copied')
const mode = ref<Mode>(props.initialMode ?? 'password')
/** Campo do item que recebe o valor gerado. */
const target = computed(() => (mode.value === 'username' ? 'username' : 'password'))
// O e-mail do login é a sugestão de base; nada daqui é persistido.
const un = reactive({ ...DEFAULT_USERNAME_OPTIONS, baseEmail: useSession().accountEmail() })
/** Pede o dado que falta, sem tratar um campo ainda vazio como erro. */
const missing = ref('')
const status = ref('')
let copiedTimer: ReturnType<typeof setTimeout> | undefined
const pw = reactive({ ...DEFAULT_PASSWORD_OPTIONS })
const ph = reactive({ ...DEFAULT_PASSPHRASE_OPTIONS })
const preview = ref('')
const bits = ref(0)
const error = ref('')

/** Trechos do valor por tipo de caractere, para colorir senhas e frases. */
const parts = computed(() => {
	if (mode.value === 'username') return [{ text: preview.value, kind: '' }]
	return (preview.value.match(/\d+|\p{L}+|[^\d\p{L}]+/gu) ?? []).map((text) => ({ text, kind: /^\d/.test(text) ? 'digit' : /^\p{L}/u.test(text) ? '' : 'symbol' }))
})

function resetCopied() {
	clearTimeout(copiedTimer)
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
		status.value = copiedText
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
.gen { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.gen--boxed { padding: 12px; border: 1px solid var(--color-border); border-radius: var(--border-radius-large); background: var(--color-background-hover); }
.gen__modes { display: flex; gap: 4px; padding: 4px; border: 1px solid var(--color-border); border-radius: var(--border-radius-large); background: var(--color-main-background); }
.gen__mode { flex: 1 1 0; min-width: 0; height: auto; margin: 0; padding-inline: 6px; line-height: 1.3; white-space: normal; border: 0; border-radius: var(--border-radius-element, 8px); background: transparent; color: var(--color-main-text); font-weight: bold; }
.gen__mode[aria-pressed='false']:hover { background: var(--color-background-hover); }
.gen__mode[aria-pressed='true'] { background: var(--color-primary-element); color: var(--color-primary-element-text); }
.gen__mode:focus-visible { outline: 2px solid var(--color-main-text); outline-offset: 1px; }
.gen__card { display: flex; flex-direction: column; gap: 8px; padding: 16px; border: 1px solid var(--color-border); border-radius: var(--border-radius-large); background: var(--color-main-background); }
.gen__value { flex-direction: row; align-items: center; gap: 4px; padding: 12px 8px 12px 16px; }
.gen__preview { flex: 1; min-width: 0; font-family: var(--font-monospace, monospace); font-size: 18px; overflow-wrap: anywhere; user-select: all; }
.gen__digit { color: var(--color-info-text, var(--color-primary-element)); }
.gen__symbol { color: var(--color-error-text); }
.gen__meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; min-height: 20px; }
.gen__status { margin-inline-start: auto; }
.gen__title { margin: 8px 0 0; font-size: var(--default-font-size, 15px); font-weight: bold; }
.gen__field { display: flex; flex-direction: column; justify-content: space-between; gap: 4px; min-width: 0; font-weight: bold; }
.gen__field input, .gen__field select { width: 100%; margin: 0; font-weight: normal; }
.gen__include { display: flex; flex-wrap: wrap; column-gap: 12px; margin: 0; padding: 0; border: 0; }
.gen__include legend { margin-block-end: 4px; font-weight: bold; }
.gen__mins { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px 16px; }
.gen__min { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.gen__min .gen__field { flex: 1; }
.gen__sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.gen__hint { margin: 0; color: var(--color-text-maxcontrast); font-size: 13px; }
</style>
