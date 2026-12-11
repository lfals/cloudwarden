<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<!-- Confirmação de senha do administrador. A janela do núcleo do Nextcloud fecha sem aviso quando a senha está errada;
     esta fica aberta e diz o que houve. Usa o mesmo endpoint e o mesmo marcador (`nc_lastLogin`). Quem usa monta com v-if. -->
<template>
	<NcDialog :open="true" :name="t('cloudwarden', 'Confirm your password')" size="small" @closing="finish(false)" @update:open="$event || finish(false)">
		<!-- O NcModal ignora o Esc quando o foco está num campo de texto. -->
		<form class="password-dialog" :aria-busy="busy" @submit.prevent="submit" @keydown.esc.stop="finish(false)">
			<p>{{ t('cloudwarden', 'To save this change, enter your Nextcloud password (not the vault master password).') }}</p>
			<NcPasswordField ref="field" v-model="password" :label="t('cloudwarden', 'Nextcloud password')" autocomplete="current-password" required :disabled="busy" :error="error !== ''" @update:model-value="error = ''" />
			<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
			<NcButton type="submit" variant="primary" wide :disabled="busy">
				<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
				{{ t('cloudwarden', 'Confirm') }}
			</NcButton>
		</form>
	</NcDialog>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import axios from '@nextcloud/axios'
import { t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcDialog from '@nextcloud/vue/components/NcDialog'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'

const emit = defineEmits<{ done: [confirmed: boolean] }>()
const password = ref('')
const busy = ref(false)
const error = ref('')
const field = ref<{ focus?: () => void; select?: () => void } | null>(null)
let finished = false

/** Responde uma vez só: fechar durante o envio vale como desistência. */
function finish(confirmed: boolean) {
	if (finished) return
	finished = true
	password.value = ''
	emit('done', confirmed)
}

onMounted(async () => {
	await nextTick()
	field.value?.focus?.()
})

async function submit() {
	if (busy.value || password.value === '') return
	busy.value = true
	error.value = ''
	try {
		const { data } = await axios.post<{ lastLogin: number }>(generateUrl('/login/confirm'), { password: password.value })
		// Um 200 que não é a resposta do Nextcloud (página de login de um proxy, por exemplo) não confirma nada.
		if (typeof data?.lastLogin !== 'number') throw new Error('unexpected response')
		;(window as unknown as { nc_lastLogin: number }).nc_lastLogin = data.lastLogin
		finish(true)
	} catch (e) {
		const response = (e as { response?: { status?: number; data?: unknown } } | null)?.response
		const status = response?.status
		// O Nextcloud recusa a senha com 403 e `[]`; um 403 de proxy ou firewall não é senha errada.
		error.value = status === 403 && Array.isArray(response?.data) ? t('cloudwarden', 'Incorrect password.')
			: status === 429 ? t('cloudwarden', 'Too many attempts. Please wait a moment.')
				: t('cloudwarden', 'Could not confirm the password. Please try again.')
	} finally {
		busy.value = false
	}
	if (finished) return
	await nextTick() // o campo volta a ficar habilitado antes de receber o foco
	field.value?.focus?.()
	field.value?.select?.()
}
</script>

<style scoped>
.password-dialog { display: flex; flex-direction: column; gap: 16px; padding-block-end: 12px; }
.password-dialog p { margin: 0; }
</style>
