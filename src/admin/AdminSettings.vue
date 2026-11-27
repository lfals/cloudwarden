<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcSettingsSection :name="t('cofre', 'Cofre')" :description="t('cofre', 'Cliente de cofre compatível com Vaultwarden. Não afiliado à Bitwarden Inc. A criptografia acontece no navegador: o Nextcloud repassa os dados do cofre já cifrados e as credenciais de autenticação, mas nunca vê a senha mestra nem a chave.')">
		<form class="cofre-admin" novalidate @submit.prevent="save">
			<NcTextField
				v-model="url"
				:label="t('cofre', 'URL do servidor Vaultwarden')"
				:helper-text="status === 'error' ? message : helper"
				:error="status === 'error'"
				type="url"
				autocomplete="off"
				spellcheck="false"
				placeholder="https://vault.exemplo.ts.net"
				@update:model-value="status = 'idle'" />
			<NcNoteCard v-if="debug" type="warning">{{ t('cofre', 'O modo debug do Nextcloud está ligado: endereços http:// são aceitos. Em produção, use sempre HTTPS.') }}</NcNoteCard>
			<NcNoteCard v-if="!valid && status === 'idle'" type="error">{{ t('cofre', 'A URL salva não é válida no modo atual (por exemplo, http:// com o debug desligado). O cofre fica indisponível até você salvar uma URL HTTPS.') }}</NcNoteCard>
			<NcNoteCard v-if="status === 'ok'" type="success" role="status" aria-live="polite">{{ t('cofre', 'Configuração salva.') }}</NcNoteCard>
			<div>
				<NcButton type="submit" variant="primary" :aria-disabled="busy" :class="{ 'is-busy': busy }">
					<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
					{{ t('cofre', 'Salvar') }}
				</NcButton>
			</div>
		</form>
	</NcSettingsSection>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import axios from '@nextcloud/axios'
import { loadState } from '@nextcloud/initial-state'
import { t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcSettingsSection from '@nextcloud/vue/components/NcSettingsSection'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import { confirmPassword, PasswordConfirmationCancelled } from './confirmPassword'

const initial = loadState<{ serverUrl: string; debug: boolean; valid: boolean }>('cofre', 'admin', { serverUrl: '', debug: false, valid: true })
const url = ref(initial.serverUrl)
const debug = initial.debug
const valid = ref(initial.valid)
const busy = ref(false)
const status = ref<'idle' | 'ok' | 'error'>('idle')
const message = ref('')
const helper = t('cofre', 'Endereço HTTPS do seu Vaultwarden, visível pelo servidor Nextcloud. Deixe vazio para desativar.')

async function save() {
	if (busy.value) return // não desabilita os controles: o foco do teclado não se perde
	busy.value = true
	status.value = 'idle'
	try {
		await confirmPassword() // trocar a URL redireciona o hash de autenticação de todos os usuários: pede a senha do admin
		const r = await axios.post<{ serverUrl: string }>(generateUrl('/apps/cofre/settings/server-url'), { url: url.value })
		url.value = r.data.serverUrl
		valid.value = true
		status.value = 'ok'
	} catch (e) {
		if (e instanceof PasswordConfirmationCancelled) return // o admin fechou o diálogo: não é falha
		status.value = 'error'
		// O wrapper do @nextcloud/axios não expõe isAxiosError: detecta pelo formato do erro.
		const res = (e as { response?: { data?: { message?: unknown } } } | null)?.response
		const serverMessage = res?.data?.message
		message.value = typeof serverMessage === 'string' && serverMessage
			? serverMessage
			: res ? t('cofre', 'Não foi possível salvar.') : (e instanceof Error && e.message ? e.message : t('cofre', 'Não foi possível salvar.'))
	} finally {
		busy.value = false
	}
}
</script>

<style scoped>
.cofre-admin { display: flex; flex-direction: column; gap: 12px; max-width: 520px; }
</style>
