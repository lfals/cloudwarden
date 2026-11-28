<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div v-if="value" class="row">
		<div class="row__text">
			<span class="row__label">{{ label }}</span>
			<span v-if="secret && !shown" class="row__value mono" role="img" :aria-label="t('cloudwarden', 'Valor oculto')">••••••••••</span>
			<span v-else class="row__value" :class="{ mono: secret }">{{ value }}</span>
		</div>
		<div class="row__actions">
			<NcButton v-if="secret" variant="tertiary" :aria-pressed="shown" @click="shown = !shown">
				<span aria-hidden="true">{{ shown ? t('cloudwarden', 'Ocultar') : t('cloudwarden', 'Mostrar') }}</span>
				<span class="sr-only">{{ shown ? t('cloudwarden', 'Ocultar {label}', { label }) : t('cloudwarden', 'Mostrar {label}', { label }) }}</span>
			</NcButton>
			<NcButton variant="secondary" @click="copy">
				<span aria-hidden="true">{{ copied ? t('cloudwarden', 'Copiado') : t('cloudwarden', 'Copiar') }}</span>
				<span class="sr-only">{{ t('cloudwarden', 'Copiar {label}', { label }) }}</span>
			</NcButton>
		</div>
		<span class="sr-only" role="status" aria-live="polite">{{ status }}</span>
	</div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '@nextcloud/l10n'
import { copySecret } from '../clipboard'
import NcButton from '@nextcloud/vue/components/NcButton'

const props = defineProps<{ label: string; value: string; secret?: boolean; valueGetter?: () => string }>()
const shown = ref(false)
const copied = ref(false)
const status = ref('')

// Nunca carregar o estado "mostrar" de um valor para outro, mesmo sem desmontar o componente.
watch(() => props.value, () => {
	shown.value = false
	copied.value = false
	status.value = ''
})

async function copy() {
	try {
		// Valores que mudam com o tempo (TOTP) são recalculados no instante da cópia.
		await copySecret(props.valueGetter ? props.valueGetter() : props.value)
		copied.value = true
		status.value = t('cloudwarden', '{label} copiado', { label: props.label })
		setTimeout(() => { copied.value = false; status.value = '' }, 2000)
	} catch {
		copied.value = false
		status.value = t('cloudwarden', 'Não foi possível copiar')
	}
}
</script>

<style scoped>
.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--color-border); }
.row__text { display: flex; flex-direction: column; min-width: 0; }
.row__label { color: var(--color-text-maxcontrast); font-size: 13px; }
.row__value { overflow-wrap: anywhere; white-space: pre-wrap; }
.mono { font-family: var(--font-monospace, monospace); }
.row__actions { display: flex; gap: 4px; flex-shrink: 0; }
.sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
</style>
