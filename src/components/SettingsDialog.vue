<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<!-- Configurações do cofre neste dispositivo. A confirmação de desativar fica no próprio diálogo: dois modais
     empilhados disputariam o foco. Quem usa monta com v-if. -->
<template>
	<NcDialog :open="true" :name="t('cloudwarden', 'Vault settings')" size="small" @closing="$emit('close')" @update:open="$event || $emit('close')">
		<!-- O NcModal ignora o Esc quando o foco está num campo (o switch é um input). -->
		<div class="settings" @keydown.esc.stop="$emit('close')">
			<h3>{{ t('cloudwarden', 'Quick unlock') }}</h3>
			<p v-if="state === 'unsupported'">{{ t('cloudwarden', 'Quick unlock is not available in this browser or at this address.') }}</p>
			<template v-else-if="state === 'off'">
				<p>{{ t('cloudwarden', 'Disabled on this device.') }}</p>
				<NcButton wide variant="primary" @click="$emit('enable')">{{ t('cloudwarden', 'Enable quick unlock') }}</NcButton>
			</template>
			<template v-else-if="state === 'on'">
				<p>{{ t('cloudwarden', 'Enabled on this device since {date}.', { date: since }) }}</p>
				<template v-if="!confirming">
					<NcCheckboxRadioSwitch type="switch" :model-value="auto" :disabled="busy" @update:model-value="setAuto">
						{{ t('cloudwarden', 'Try quick unlock automatically when the app opens') }}
					</NcCheckboxRadioSwitch>
					<NcButton ref="disableButton" wide variant="secondary" :disabled="busy" @click="ask">{{ t('cloudwarden', 'Disable quick unlock') }}</NcButton>
				</template>
				<div v-else class="settings__confirm" role="group" aria-labelledby="cloudwarden-disable-question">
					<p id="cloudwarden-disable-question">{{ t('cloudwarden', 'Disable quick unlock? The record in this browser will be erased and only the master password will open the vault.') }}</p>
					<NcButton ref="cancelButton" wide variant="secondary" :disabled="busy" @click="cancel">{{ t('cloudwarden', 'Cancel') }}</NcButton>
					<NcButton wide variant="error" :disabled="busy" aria-describedby="cloudwarden-disable-question" @click="disable">{{ t('cloudwarden', 'Disable') }}</NcButton>
				</div>
			</template>
			<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		</div>
	</NcDialog>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { getCanonicalLocale, t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcDialog from '@nextcloud/vue/components/NcDialog'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import { passkeySupported } from '../api/passkey'
import { hasUid } from '../api/quickUnlockStore'
import { useSession } from '../stores/session'

const emit = defineEmits<{ close: []; enable: []; disabled: [] }>()
const session = useSession()
const state = ref<'loading' | 'unsupported' | 'off' | 'on'>('loading')
const since = ref('')
const auto = ref(false)
const busy = ref(false)
const confirming = ref(false)
const error = ref('')
const disableButton = ref<{ $el?: HTMLElement } | null>(null)
const cancelButton = ref<{ $el?: HTMLElement } | null>(null)
const failed = () => t('cloudwarden', 'Could not complete the operation. Please try again.')

onMounted(async () => {
	try {
		if (!hasUid() || !(await passkeySupported())) {
			state.value = 'unsupported'
			return
		}
		const info = await session.quickUnlockInfo()
		if (info) {
			const date = new Date(info.createdAt)
			since.value = Number.isNaN(date.getTime()) ? info.createdAt : date.toLocaleDateString(getCanonicalLocale(), { dateStyle: 'long' })
			auto.value = info.auto
		}
		state.value = info ? 'on' : 'off'
	} catch {
		state.value = 'unsupported' // armazenamento indisponível
	}
})

async function setAuto(value: boolean) {
	error.value = ''
	busy.value = true
	try {
		await session.setQuickUnlockAuto(value)
		auto.value = value
	} catch {
		error.value = failed()
	} finally {
		busy.value = false
	}
}
async function ask() {
	error.value = ''
	confirming.value = true
	await nextTick()
	cancelButton.value?.$el?.focus() // o foco começa na saída segura
}
async function cancel() {
	confirming.value = false
	await nextTick()
	disableButton.value?.$el?.focus()
}
async function disable() {
	busy.value = true
	try {
		await session.disableQuickUnlock()
		emit('disabled')
	} catch {
		error.value = failed()
	} finally {
		busy.value = false
	}
}
</script>

<style scoped>
.settings { display: flex; flex-direction: column; gap: 12px; padding-block-end: 12px; }
.settings h3, .settings p { margin: 0; }
.settings h3 { font-size: 1.1em; }
.settings__confirm { display: flex; flex-direction: column; gap: 8px; }
</style>
