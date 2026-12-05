<!--
  SPDX-FileCopyrightText: 2026 Vitor Mattos
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<form class="registration" :aria-busy="busy" @submit.prevent="sent ? finish() : start()">
		<p>{{ t('cloudwarden', 'Your vault has not been created yet. Use your institutional email to get started.') }}</p>
		<NcTextField :model-value="email" :label="t('cloudwarden', 'Email')" type="email" readonly />
		<template v-if="sent">
			<NcNoteCard type="info">{{ t('cloudwarden', 'We sent a confirmation link to your email. Copy the entire link address and paste it below without opening the registration page.') }}</NcNoteCard>
			<NcTextField v-model="link" :label="t('cloudwarden', 'Confirmation link')" :disabled="busy" autocomplete="off" spellcheck="false" required />
			<p>{{ t('cloudwarden', 'Choose a long, unique master password of at least 16 characters. A phrase of five random words is a good option. Memorize it: the administrator cannot recover your master password or the contents of your vault.') }}</p>
			<NcPasswordField v-model="password" :label="t('cloudwarden', 'Master password')" autocomplete="new-password" :disabled="busy" required />
			<NcPasswordField v-model="confirmation" :label="t('cloudwarden', 'Confirm master password')" autocomplete="new-password" :disabled="busy" required />
		</template>
		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		<NcButton type="submit" variant="primary" wide :disabled="busy">
			<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
			{{ sent ? t('cloudwarden', 'Confirm and create my vault') : t('cloudwarden', 'Create my vault') }}
		</NcButton>
		<NcButton v-if="sent" variant="tertiary" wide :disabled="busy" @click="start">{{ t('cloudwarden', 'Resend confirmation link') }}</NcButton>
	</form>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { t } from '@nextcloud/l10n'
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import { registrationKeys, validMasterPassword, verificationToken } from '../crypto/registration'

const props = defineProps<{ email: string }>()
const emit = defineEmits<{ created: [password: string] }>()
const sent = ref(false)
const busy = ref(false)
const link = ref('')
const password = ref('')
const confirmation = ref('')
const error = ref('')
const controller = new AbortController()
onBeforeUnmount(() => {
	controller.abort()
	link.value = ''
	password.value = ''
	confirmation.value = ''
})

async function start() {
	if (busy.value) return
	busy.value = true
	error.value = ''
	try {
		await axios.post(generateUrl('/apps/cloudwarden/provisioning/start'), {}, { signal: controller.signal })
		if (!controller.signal.aborted) {
			sent.value = true
			link.value = ''
		}
	} catch {
		if (!controller.signal.aborted) error.value = t('cloudwarden', 'Could not send the link. Check with your administrator or try again later.')
	} finally {
		busy.value = false
	}
}

async function finish() {
	if (busy.value) return
	error.value = ''
	const token = verificationToken(link.value, props.email)
	if (!token) {
		error.value = t('cloudwarden', 'The confirmation link does not match your email.')
		return
	}
	if (!validMasterPassword(password.value) || password.value !== confirmation.value) {
		error.value = t('cloudwarden', 'Your master password must have at least 16 characters and match the confirmation.')
		return
	}
	busy.value = true
	try {
		const keys = await registrationKeys(props.email, password.value, controller.signal)
		if (controller.signal.aborted) return
		await axios.post(generateUrl('/apps/cloudwarden/provisioning/finish'), { verificationToken: token, ...keys }, { signal: controller.signal })
		if (!controller.signal.aborted) emit('created', password.value)
	} catch {
		if (!controller.signal.aborted) error.value = t('cloudwarden', 'Could not create the vault. The link may have expired or the account may already exist. Reload the page before trying again.')
	} finally {
		password.value = ''
		confirmation.value = ''
		busy.value = false
	}
}
</script>

<style scoped>
.registration { display: flex; flex-direction: column; gap: 16px; }
</style>
