<!--
  SPDX-FileCopyrightText: 2026 Vitor Mattos
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<form class="registration" :aria-busy="busy" @submit.prevent="sent ? finish() : start()">
		<p>{{ t('cloudwarden', 'Seu cofre ainda não foi criado. Use seu e-mail institucional para começar.') }}</p>
		<NcTextField :model-value="email" :label="t('cloudwarden', 'E-mail')" type="email" readonly />
		<template v-if="sent">
			<NcNoteCard type="info">{{ t('cloudwarden', 'Enviamos um link de confirmação ao seu e-mail. Copie o endereço completo do link e cole abaixo, sem abrir a página de cadastro.') }}</NcNoteCard>
			<NcTextField v-model="link" :label="t('cloudwarden', 'Link de confirmação')" :disabled="busy" autocomplete="off" spellcheck="false" required />
			<p>{{ t('cloudwarden', 'Escolha uma senha mestra longa e exclusiva, com pelo menos 16 caracteres. Uma frase de cinco palavras aleatórias é uma boa opção. Memorize-a: o administrador não pode recuperar sua senha mestra nem o conteúdo do cofre.') }}</p>
			<NcPasswordField v-model="password" :label="t('cloudwarden', 'Senha mestra')" autocomplete="new-password" :disabled="busy" required />
			<NcPasswordField v-model="confirmation" :label="t('cloudwarden', 'Confirme a senha mestra')" autocomplete="new-password" :disabled="busy" required />
		</template>
		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		<NcButton type="submit" variant="primary" wide :disabled="busy">
			<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
			{{ sent ? t('cloudwarden', 'Confirmar e criar meu cofre') : t('cloudwarden', 'Criar meu cofre') }}
		</NcButton>
		<NcButton v-if="sent" variant="tertiary" wide :disabled="busy" @click="start">{{ t('cloudwarden', 'Reenviar link de confirmação') }}</NcButton>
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
		if (!controller.signal.aborted) error.value = t('cloudwarden', 'Não foi possível enviar o link. Verifique com o administrador ou tente novamente mais tarde.')
	} finally {
		busy.value = false
	}
}

async function finish() {
	if (busy.value) return
	error.value = ''
	const token = verificationToken(link.value, props.email)
	if (!token) {
		error.value = t('cloudwarden', 'O link de confirmação não corresponde ao seu e-mail.')
		return
	}
	if (!validMasterPassword(password.value) || password.value !== confirmation.value) {
		error.value = t('cloudwarden', 'A senha mestra precisa ter pelo menos 16 caracteres e coincidir com a confirmação.')
		return
	}
	busy.value = true
	try {
		const keys = await registrationKeys(props.email, password.value, controller.signal)
		if (controller.signal.aborted) return
		await axios.post(generateUrl('/apps/cloudwarden/provisioning/finish'), { verificationToken: token, ...keys }, { signal: controller.signal })
		if (!controller.signal.aborted) emit('created', password.value)
	} catch {
		if (!controller.signal.aborted) error.value = t('cloudwarden', 'Não foi possível criar o cofre. O link pode ter expirado ou a conta já pode existir. Recarregue a página antes de tentar novamente.')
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
