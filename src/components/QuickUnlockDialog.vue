<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<!-- Ativação do desbloqueio rápido em dois passos. O segundo tem o próprio botão: o Safari só abre o pedido de
     passkey a partir de um clique, e a conferência da senha (KDF) demora. Quem usa monta com v-if. -->
<template>
	<NcDialog :open="true" :name="t('cloudwarden', 'Enable quick unlock')" size="small" @closing="$emit('close')" @update:open="$event || $emit('close')">
		<!-- O NcModal ignora o Esc quando o foco está num campo de texto; sem isto o teclado não fecha o diálogo. -->
		<form class="quickdialog" :aria-busy="busy" @submit.prevent="submit" @keydown.esc.stop="$emit('close')">
			<p>{{ t('cloudwarden', 'Unlock this vault with Touch ID, Windows Hello or a security key. An encrypted copy of your vault key is stored in this browser. Enable it only on a device you trust.') }}</p>
			<NcPasswordField v-if="!finish" ref="passwordField" v-model="password" :label="t('cloudwarden', 'Master password')" autocomplete="current-password" required :disabled="busy" :error="error !== ''" @update:model-value="error = ''" />
			<p v-else role="status">{{ t('cloudwarden', 'Password confirmed. Now create the passkey: your device may ask for confirmation twice.') }}</p>
			<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
			<NcButton ref="submitButton" type="submit" variant="primary" wide :disabled="busy">
				<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
				{{ finish ? t('cloudwarden', 'Create passkey') : t('cloudwarden', 'Continue') }}
			</NcButton>
		</form>
	</NcDialog>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcDialog from '@nextcloud/vue/components/NcDialog'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import { isPromptDismissed, PrfUnsupportedError } from '../api/passkey'
import { VaultLockedError } from '../api/errors'
import { useSession } from '../stores/session'

const emit = defineEmits<{ close: []; enabled: [] }>()
const session = useSession()
const password = ref('')
const busy = ref(false)
const error = ref('')
const finish = shallowRef<(() => Promise<void>) | null>(null)
const passwordField = ref<{ focus?: () => void } | null>(null)
const submitButton = ref<{ $el?: HTMLElement } | null>(null)
let closed = false
onBeforeUnmount(() => { closed = true; password.value = '' })

async function submit() {
	if (busy.value) return
	busy.value = true
	error.value = ''
	try {
		if (finish.value) {
			await finish.value()
			if (!closed) emit('enabled')
			return
		}
		const next = await session.prepareQuickUnlock(password.value)
		password.value = ''
		if (next) finish.value = next
		else error.value = t('cloudwarden', 'Incorrect master password.')
	} catch (e) {
		error.value = e instanceof PrfUnsupportedError || e instanceof VaultLockedError ? e.message
			: isPromptDismissed(e) ? t('cloudwarden', 'The passkey request was cancelled or timed out.')
				: t('cloudwarden', 'Could not enable quick unlock. Please try again.')
	} finally {
		busy.value = false
	}
	await nextTick()
	if (finish.value) submitButton.value?.$el?.focus()
	else passwordField.value?.focus?.()
}
</script>

<style scoped>
.quickdialog { display: flex; flex-direction: column; gap: 16px; padding-block-end: 12px; }
.quickdialog p { margin: 0; }
</style>
