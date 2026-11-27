<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcSettingsSection :name="t('cofre', 'Cofre')" :description="t('cofre', 'Cliente de cofre compatível com Vaultwarden. Não afiliado à Bitwarden Inc. A criptografia acontece no navegador: o Nextcloud só repassa dados já cifrados.')">
		<form class="cofre-admin" @submit.prevent="save">
			<NcTextField
				v-model="url"
				:label="t('cofre', 'URL do servidor Vaultwarden')"
				:helper-text="helper"
				type="url"
				inputmode="url"
				autocomplete="off"
				spellcheck="false"
				placeholder="https://vault.exemplo.ts.net"
				:error="status === 'error'"
				:disabled="busy" />
			<NcNoteCard v-if="debug" type="warning">{{ t('cofre', 'O modo debug do Nextcloud está ligado: endereços http:// são aceitos. Em produção, use sempre HTTPS.') }}</NcNoteCard>
			<NcNoteCard v-if="status === 'error'" type="error" show-alert>{{ message }}</NcNoteCard>
			<NcNoteCard v-else-if="status === 'ok'" type="success">{{ t('cofre', 'Configuração salva.') }}</NcNoteCard>
			<div>
				<NcButton type="submit" variant="primary" :disabled="busy">
					<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
					{{ t('cofre', 'Salvar') }}
				</NcButton>
			</div>
		</form>
	</NcSettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import axios from '@nextcloud/axios'
import { loadState } from '@nextcloud/initial-state'
import { t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcSettingsSection from '@nextcloud/vue/components/NcSettingsSection'
import NcTextField from '@nextcloud/vue/components/NcTextField'

const initial = loadState<{ serverUrl: string; debug: boolean }>('cofre', 'admin', { serverUrl: '', debug: false })
const url = ref(initial.serverUrl)
const debug = initial.debug
const busy = ref(false)
const status = ref<'idle' | 'ok' | 'error'>('idle')
const message = ref('')
const helper = computed(() => t('cofre', 'Endereço HTTPS do seu Vaultwarden, visível pelo servidor Nextcloud. Deixe vazio para desativar.'))

async function save() {
	busy.value = true
	status.value = 'idle'
	try {
		const r = await axios.post<{ serverUrl: string }>(generateUrl('/apps/cofre/settings/server-url'), { url: url.value })
		url.value = r.data.serverUrl
		status.value = 'ok'
	} catch (e) {
		status.value = 'error'
		message.value = (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? t('cofre', 'Não foi possível salvar.')
	} finally {
		busy.value = false
	}
}
</script>

<style scoped>
.cofre-admin { display: flex; flex-direction: column; gap: 12px; max-width: 520px; }
</style>
