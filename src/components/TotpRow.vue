<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div v-if="parsed.ok" class="totp">
		<CopyRow :label="t('cofre', 'Código de verificação')" :value="state.code" />
		<div class="totp__timer">
			<div class="totp__bar" role="presentation"><div class="totp__fill" :style="{ width: (state.remaining / state.period) * 100 + '%' }" /></div>
			<span class="totp__text">{{ n('cofre', 'Expira em %n segundo', 'Expira em %n segundos', state.remaining) }}</span>
		</div>
	</div>
	<NcNoteCard v-else-if="parsed.reason !== 'vazio'" type="warning">{{ parsed.reason }}</NcNoteCard>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { n, t } from '@nextcloud/l10n'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import CopyRow from './CopyRow.vue'
import { parseTotp, totpState } from '../crypto/totp'

const props = defineProps<{ secret: string }>()
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 1000) })
onBeforeUnmount(() => { if (timer !== undefined) clearInterval(timer) })

const parsed = computed(() => parseTotp(props.secret))
const state = computed(() => {
	const p = parsed.value
	return p.ok ? totpState(p.totp, now.value) : { code: '', period: 30, remaining: 0 }
})
</script>

<style scoped>
.totp__timer { display: flex; align-items: center; gap: 12px; padding: 4px 0 8px; }
.totp__bar { flex: 1; height: 4px; border-radius: 2px; background: var(--color-background-dark); overflow: hidden; }
.totp__fill { height: 100%; background: var(--color-primary-element); transition: width 1s linear; }
.totp__text { color: var(--color-text-maxcontrast); font-size: 13px; white-space: nowrap; }
</style>
