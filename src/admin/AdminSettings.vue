<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcSettingsSection :name="appName" :description="t('cloudwarden', 'Cliente de cofre compatível com Vaultwarden. Não afiliado à Bitwarden Inc. A criptografia acontece no navegador: o Nextcloud repassa os dados do cofre já cifrados e as credenciais de autenticação, mas nunca vê a senha mestra nem a chave.')">
		<form class="cloudwarden-admin branding-settings" @submit.prevent="saveDisplayName">
			<NcTextField v-model="displayName"
				:label="t('cloudwarden', 'Nome de exibição do aplicativo')"
				:placeholder="t('cloudwarden', 'Cloudwarden')"
				:helper-text="t('cloudwarden', 'Até 80 caracteres. Deixe em branco para restaurar o nome original.')"
				:disabled="brandingBusy" :error="brandingError" />
			<NcNoteCard v-if="brandingError" type="error" show-alert>{{ t('cloudwarden', 'Não foi possível salvar o nome. Use até 80 caracteres de texto simples, sem controles ou marcação.') }}</NcNoteCard>
			<NcButton type="submit" variant="primary" :disabled="brandingBusy">{{ t('cloudwarden', 'Salvar nome de exibição') }}</NcButton>
		</form>

		<form class="cloudwarden-admin" novalidate @submit.prevent="save">
			<NcTextField
				v-model="url"
				:label="t('cloudwarden', 'URL do servidor Vaultwarden')"
				:helper-text="status === 'error' ? message : helper"
				:error="status === 'error'"
				type="url"
				autocomplete="off"
				spellcheck="false"
				placeholder="https://vault.exemplo.ts.net"
				@update:model-value="status = 'idle'" />
			<NcNoteCard v-if="debug" type="warning">{{ t('cloudwarden', 'O modo debug do Nextcloud está ligado: endereços http:// são aceitos. Em produção, use sempre HTTPS.') }}</NcNoteCard>
			<NcNoteCard v-if="!valid && status === 'idle'" type="error">{{ t('cloudwarden', 'A URL salva não é válida no modo atual (por exemplo, http:// com o debug desligado). O cofre fica indisponível até você salvar uma URL HTTPS.') }}</NcNoteCard>
			<NcNoteCard v-if="status === 'ok'" type="success" role="status" aria-live="polite">{{ t('cloudwarden', 'Configuração salva.') }}</NcNoteCard>
			<div>
				<NcButton type="submit" variant="primary" :aria-disabled="busy" :class="{ 'is-busy': busy }">
					<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
					{{ t('cloudwarden', 'Salvar') }}
				</NcButton>
			</div>
		</form>
		<form class="cloudwarden-admin provisioning-settings" @submit.prevent="saveProvisioning">
			<label for="cloudwarden-auth-mode">{{ t('cloudwarden', 'Modo de autenticação') }}</label>
			<select id="cloudwarden-auth-mode" v-model="authMode" :disabled="provisioningBusy">
				<option value="password">{{ t('cloudwarden', 'E-mail e senha mestra') }}</option>
				<option value="provisioning" :disabled="!provisioningConfigured">{{ t('cloudwarden', 'Criação automática de contas com o e-mail institucional do Nextcloud') }}</option>
				<option value="sso" :disabled="!ssoConfigured">{{ t('cloudwarden', 'SSO nativo (OpenID Connect)') }}</option>
			</select>
			<p>{{ t('cloudwarden', 'Ao acessar o app, usuários sem cofre poderão criá-lo; usuários existentes informarão a senha mestra. O e-mail deve ser gerenciado pelo administrador.') }}</p>
			<NcNoteCard v-if="!provisioningConfigured" type="warning">{{ t('cloudwarden', 'Configure a credencial de integração e a URL vinculada no config.php e um cache distribuído. Consulte o guia de implantação. O token administrativo nunca é enviado ao navegador.') }}</NcNoteCard>
			<NcNoteCard v-if="!ssoConfigured" type="info">{{ t('cloudwarden', 'Para habilitar SSO, configure OpenID Connect no Vaultwarden e o retorno fixo no proxy reverso conforme o guia de implantação. SSO não usa token administrativo.') }}</NcNoteCard>
			<NcNoteCard v-if="(authMode === 'sso' && !ssoConfigured) || (authMode === 'provisioning' && !provisioningConfigured)" type="error">{{ t('cloudwarden', 'O modo selecionado não está configurado para a URL atual e está inativo: os usuários voltam ao login por e-mail e senha mestra. Corrija a configuração ou escolha "E-mail e senha mestra" e salve.') }}</NcNoteCard>
			<NcNoteCard v-if="provisioningStatus === 'ok'" type="success">{{ t('cloudwarden', 'Configuração salva.') }}</NcNoteCard>
			<NcNoteCard v-if="provisioningStatus === 'error'" type="error">{{ t('cloudwarden', 'Não foi possível salvar.') }}</NcNoteCard>
			<NcButton type="submit" variant="primary" :disabled="provisioningBusy || (authMode === 'provisioning' && !provisioningConfigured) || (authMode === 'sso' && !ssoConfigured)">{{ t('cloudwarden', 'Salvar modo de autenticação') }}</NcButton>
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
import type { AuthenticationMode } from '../api/ssoFlow'
import { confirmPassword, PasswordConfirmationCancelled } from './confirmPassword'

const initial = loadState<{ serverUrl: string; displayName?: string; appName?: string; debug: boolean; valid: boolean; authenticationMode?: AuthenticationMode; provisioningConfigured?: boolean; ssoConfigured?: boolean }>('cloudwarden', 'admin', { serverUrl: '', debug: false, valid: true })
const appName = initial.appName ?? t('cloudwarden', 'Cloudwarden')
const displayName = ref(initial.displayName ?? '')
const brandingBusy = ref(false)
const brandingError = ref(false)

async function saveDisplayName() {
	if (brandingBusy.value) return
	brandingBusy.value = true
	brandingError.value = false
	try {
		await confirmPassword()
		await axios.post(generateUrl('/apps/cloudwarden/settings/display-name'), { name: displayName.value })
		// Reload the core menu and admin section along with the app title.
		window.location.reload()
	} catch (e) {
		if (!(e instanceof PasswordConfirmationCancelled)) brandingError.value = true
	} finally {
		brandingBusy.value = false
	}
}

const url = ref(initial.serverUrl)
const authMode = ref<AuthenticationMode>(initial.authenticationMode ?? 'password')
const ssoConfigured = ref(initial.ssoConfigured ?? false)
const provisioningConfigured = ref(initial.provisioningConfigured ?? false)
const provisioningBusy = ref(false)
const provisioningStatus = ref<'idle' | 'ok' | 'error'>('idle')

async function saveProvisioning() {
	if (provisioningBusy.value) return
	provisioningBusy.value = true
	provisioningStatus.value = 'idle'
	try {
		await confirmPassword()
		const response = await axios.post<{ mode: AuthenticationMode }>(generateUrl('/apps/cloudwarden/settings/authentication-mode'), { mode: authMode.value })
		authMode.value = response.data.mode
		provisioningStatus.value = 'ok'
	} catch (e) {
		if (!(e instanceof PasswordConfirmationCancelled)) provisioningStatus.value = 'error'
	} finally {
		provisioningBusy.value = false
	}
}
const debug = initial.debug
const valid = ref(initial.valid)
const busy = ref(false)
const status = ref<'idle' | 'ok' | 'error'>('idle')
const message = ref('')
const helper = t('cloudwarden', 'Endereço HTTPS do seu Vaultwarden, visível pelo servidor Nextcloud. Deixe vazio para desativar.')

async function save() {
	if (busy.value) return // não desabilita os controles: o foco do teclado não se perde
	busy.value = true
	status.value = 'idle'
	try {
		await confirmPassword() // trocar a URL redireciona o hash de autenticação de todos os usuários: pede a senha do admin
		const r = await axios.post<{ serverUrl: string }>(generateUrl('/apps/cloudwarden/settings/server-url'), { url: url.value })
		// The bindings in config.php match only the URL they were checked against at page load.
		const unchanged = r.data.serverUrl === initial.serverUrl
		provisioningConfigured.value = unchanged && (initial.provisioningConfigured ?? false)
		ssoConfigured.value = unchanged && (initial.ssoConfigured ?? false)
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
			: res ? t('cloudwarden', 'Não foi possível salvar.') : (e instanceof Error && e.message ? e.message : t('cloudwarden', 'Não foi possível salvar.'))
	} finally {
		busy.value = false
	}
}
</script>

<style scoped>
.provisioning-settings { margin-top: 24px; }
.branding-settings { margin-bottom: 24px; }
.cloudwarden-admin { display: flex; flex-direction: column; gap: 12px; max-width: 520px; }
</style>
