<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div v-if="parsed.ok" class="totp">
		<CopyRow :label="t('cloudwarden', 'Código de verificação')" :value="state.code" :value-getter="currentCode" />
		<div class="totp__timer">
			<div class="totp__bar" aria-hidden="true"><div class="totp__fill" :style="{ width: (state.remaining / state.period) * 100 + '%', transition: state.remaining === state.period ? 'none' : undefined }" /></div>
			<span class="totp__text">{{ n('cloudwarden', 'Expira em %n segundo', 'Expira em %n segundos', state.remaining) }}</span>
		</div>
	</div>
	<NcNoteCard v-else-if="parsed.reason !== 'empty'" type="warning">{{ errorText }}</NcNoteCard>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { n, t } from '@nextcloud/l10n'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import CopyRow from './CopyRow.vue'
import { parseTotp, totpState } from '../crypto/totp'

const props = defineProps<{ secret: string }>()
const parsed = computed(() => parseTotp(props.secret))
const now = ref(Date.now())

// Tique alinhado à virada do segundo: o código exibido (e copiado) nunca fica vencido por até 1 s.
let timer: ReturnType<typeof setTimeout> | undefined
function tick() {
	now.value = Date.now()
	timer = setTimeout(tick, 1000 - (now.value % 1000) + 5)
}
function resync() {
	if (!parsed.value.ok) return
	if (timer !== undefined) clearTimeout(timer)
	tick()
}
onMounted(() => {
	if (parsed.value.ok) tick()
	document.addEventListener('visibilitychange', resync)
})
onBeforeUnmount(() => {
	if (timer !== undefined) clearTimeout(timer)
	document.removeEventListener('visibilitychange', resync)
})
/** Código no instante exato da cópia, independente do último tique renderizado. */
function currentCode(): string {
	const p = parsed.value
	return p.ok ? totpState(p.totp, Date.now()).code : ''
}

const state = computed(() => {
	const p = parsed.value
	return p.ok ? totpState(p.totp, now.value) : { code: '', period: 30, remaining: 0 }
})
const errorText = computed(() => {
	const p = parsed.value
	if (p.ok) return ''
	return ({
		steam: t('cloudwarden', 'Códigos Steam ainda não são suportados.'),
		hotp: t('cloudwarden', 'Apenas códigos baseados em tempo (TOTP) são suportados.'),
		invalid: t('cloudwarden', 'O segredo TOTP deste item é inválido.'),
		empty: '',
	} as Record<string, string>)[p.reason]
})
</script>

<style scoped>
/* O divisor fica no bloco inteiro (código + barra), não só embaixo do código. */
.totp { border-bottom: 1px solid var(--color-border); }
.totp :deep(.row) { border-bottom: 0; padding-bottom: 4px; }
.totp :deep(.row__value) { font-variant-numeric: tabular-nums; letter-spacing: 0.04em; }
.totp__timer { display: flex; align-items: center; gap: 12px; padding: 0 0 10px; }
.totp__bar { flex: 1; height: 4px; border-radius: 2px; background: var(--color-background-dark); overflow: hidden; }
.totp__fill { height: 100%; background: var(--color-primary-element); transition: width 1s linear; }
.totp__text { color: var(--color-text-maxcontrast); font-size: 13px; white-space: nowrap; font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) { .totp__fill { transition: none; } }
</style>
