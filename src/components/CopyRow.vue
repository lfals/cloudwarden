<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div v-if="value" class="row">
		<div class="row__text">
			<span class="row__label">{{ label }}</span>
			<span class="row__value" :class="{ mono: secret }">{{ secret && !shown ? '••••••••••' : value }}</span>
		</div>
		<div class="row__actions">
			<NcButton v-if="secret" variant="tertiary" :aria-label="shown ? t('cofre', 'Ocultar') : t('cofre', 'Mostrar')" @click="shown = !shown">
				{{ shown ? t('cofre', 'Ocultar') : t('cofre', 'Mostrar') }}
			</NcButton>
			<NcButton variant="secondary" :aria-label="t('cofre', 'Copiar {label}', { label })" @click="copy">
				{{ copied ? t('cofre', 'Copiado') : t('cofre', 'Copiar') }}
			</NcButton>
		</div>
	</div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'

const props = defineProps<{ label: string; value: string; secret?: boolean }>()
const shown = ref(false)
const copied = ref(false)

async function copy() {
	try {
		await navigator.clipboard.writeText(props.value)
		copied.value = true
		setTimeout(() => { copied.value = false }, 2000)
		// Limpeza best-effort após 30 s (pode falhar se a aba perder o foco).
		setTimeout(() => { navigator.clipboard.writeText('').catch(() => {}) }, 30_000)
	} catch {
		copied.value = false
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
</style>
