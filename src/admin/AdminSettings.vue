<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcSettingsSection :name="appName" :description="t('cloudwarden', 'Vault client compatible with Vaultwarden. Not affiliated with Bitwarden Inc. Encryption happens in the browser: Nextcloud relays the already-encrypted vault data and the authentication credentials, but never sees the master password or the key.')">
		<form class="cloudwarden-admin branding-settings" @submit.prevent="saveDisplayName">
			<NcTextField v-model="displayName"
				:label="t('cloudwarden', 'Application display name')"
				:placeholder="t('cloudwarden', 'Cloudwarden')"
				:helper-text="t('cloudwarden', 'Up to 80 characters. Leave blank to restore the original name.')"
				:readonly="brandingBusy" :error="brandingError === 'invalid'" />
			<NcNoteCard v-if="brandingError === 'invalid'" type="error" show-alert>{{ t('cloudwarden', 'Could not save the name. Use up to 80 plain-text characters, without control characters or markup.') }}</NcNoteCard>
			<NcNoteCard v-if="brandingError === 'failed'" type="error" show-alert>{{ t('cloudwarden', 'Could not save.') }}</NcNoteCard>
			<NcButton type="submit" variant="primary" :aria-disabled="brandingBusy" :class="{ 'is-busy': brandingBusy }">{{ t('cloudwarden', 'Save display name') }}</NcButton>
		</form>

		<form class="cloudwarden-admin" novalidate @submit.prevent="save">
			<NcTextField
				v-model="url"
				:label="t('cloudwarden', 'Vaultwarden server URL')"
				:helper-text="status === 'error' ? message : helper"
				:error="status === 'error'"
				type="url"
				autocomplete="off"
				spellcheck="false"
				placeholder="https://vault.example.ts.net"
				@update:model-value="status = 'idle'" />
			<NcNoteCard v-if="debug" type="warning">{{ t('cloudwarden', 'Nextcloud debug mode is on: http:// addresses are accepted. In production, always use HTTPS.') }}</NcNoteCard>
			<NcNoteCard v-if="!valid && status === 'idle'" type="error">{{ t('cloudwarden', 'The saved URL is not valid in the current mode (for example, http:// with debug off). The vault stays unavailable until you save an HTTPS URL.') }}</NcNoteCard>
			<NcNoteCard v-if="status === 'ok'" type="success" role="status" aria-live="polite">{{ t('cloudwarden', 'Settings saved.') }}</NcNoteCard>
			<div>
				<NcButton type="submit" variant="primary" :aria-disabled="busy" :class="{ 'is-busy': busy }">
					<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
					{{ t('cloudwarden', 'Save') }}
				</NcButton>
			</div>
		</form>
		<form class="cloudwarden-admin provisioning-settings" @submit.prevent="saveProvisioning">
			<label for="cloudwarden-auth-mode">{{ t('cloudwarden', 'Authentication mode') }}</label>
			<select id="cloudwarden-auth-mode" v-model="authMode" :disabled="provisioningBusy">
				<option value="password">{{ t('cloudwarden', 'Email and master password') }}</option>
				<option value="provisioning" :disabled="!provisioningConfigured">{{ t('cloudwarden', 'Automatic account creation using the Nextcloud institutional email') }}</option>
				<option value="sso" :disabled="!ssoConfigured">{{ t('cloudwarden', 'Native SSO (OpenID Connect)') }}</option>
			</select>
			<p v-if="authMode === 'provisioning'">{{ t('cloudwarden', 'When opening the app, new users can create a vault; existing users enter their master password. The email must be managed by the administrator.') }}</p>
			<details v-if="!provisioningConfigured || !ssoConfigured" class="mode-setup" :open="selectedModeUnavailable">
				<summary>{{ t('cloudwarden', 'How to enable unavailable authentication modes') }}</summary>
				<NcNoteCard v-if="!provisioningConfigured" type="info">{{ t('cloudwarden', 'To enable automatic account creation, configure the integration credential and bound URL in config.php and a distributed cache. See the deployment guide. The administrative token is never sent to the browser.') }}</NcNoteCard>
				<NcNoteCard v-if="!ssoConfigured" type="info">{{ t('cloudwarden', 'To enable SSO, configure OpenID Connect in Vaultwarden and the fixed callback in your reverse proxy as described in the deployment guide. SSO does not use an admin token.') }}</NcNoteCard>
			</details>
			<NcNoteCard v-if="selectedModeUnavailable" type="error">{{ t('cloudwarden', 'The selected mode is not configured for the current URL and is inactive: users fall back to email and master password sign-in. Fix the configuration or choose "Email and master password" and save.') }}</NcNoteCard>
			<NcNoteCard v-if="provisioningStatus === 'ok'" type="success">{{ t('cloudwarden', 'Settings saved.') }}</NcNoteCard>
			<NcNoteCard v-if="provisioningStatus === 'error'" type="error">{{ t('cloudwarden', 'Could not save.') }}</NcNoteCard>
			<NcButton type="submit" variant="primary" :disabled="selectedModeUnavailable" :aria-disabled="provisioningBusy" :class="{ 'is-busy': provisioningBusy }">{{ t('cloudwarden', 'Save authentication mode') }}</NcButton>
		</form>

		<div class="cloudwarden-admin quick-unlock-settings">
			<NcCheckboxRadioSwitch type="switch" :model-value="quickUnlock" :loading="quickUnlockBusy" aria-describedby="cloudwarden-quick-unlock-help" @update:model-value="saveQuickUnlock">
				{{ t('cloudwarden', 'Allow quick unlock with Touch ID, Windows Hello or passkey') }}
			</NcCheckboxRadioSwitch>
			<p id="cloudwarden-quick-unlock-help" class="quick-unlock-help">{{ t('cloudwarden', 'When turned off, users unlock only with the master password or single sign-on, and each browser that opens the app meanwhile erases its quick unlock record. Passkeys stay saved in the password manager.') }}</p>
			<!-- A região viva existe antes do texto, para o leitor de tela anunciar a mudança. -->
			<div role="status">
				<NcNoteCard v-if="quickUnlockStatus === 'ok'" type="success">{{ t('cloudwarden', 'Settings saved.') }}</NcNoteCard>
			</div>
			<NcNoteCard v-if="quickUnlockStatus === 'error'" type="error" show-alert>{{ t('cloudwarden', 'Could not save.') }}</NcNoteCard>
		</div>
		<AdminPasswordDialog v-if="passwordAnswer" @done="answerPassword" />
	</NcSettingsSection>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import axios from '@nextcloud/axios'
import { loadState } from '@nextcloud/initial-state'
import { t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcSettingsSection from '@nextcloud/vue/components/NcSettingsSection'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import type { AuthenticationMode } from '../api/ssoFlow'
import { confirmPassword, PasswordConfirmationCancelled } from './confirmPassword'
import AdminPasswordDialog from './AdminPasswordDialog.vue'

const initial = loadState<{ serverUrl: string; displayName?: string; appName?: string; debug: boolean; valid: boolean; authenticationMode?: AuthenticationMode; provisioningConfigured?: boolean; ssoConfigured?: boolean; quickUnlock?: boolean }>('cloudwarden', 'admin', { serverUrl: '', debug: false, valid: true })
const appName = initial.appName ?? t('cloudwarden', 'Cloudwarden')
const displayName = ref(initial.displayName ?? '')
const brandingBusy = ref(false)
const brandingError = ref<'' | 'invalid' | 'failed'>('')

/** Quem espera a resposta do diálogo de senha; com valor, o diálogo está aberto. */
const passwordAnswer = shallowRef<((confirmed: boolean) => void) | null>(null)
function askPassword(): Promise<boolean> {
	// Um pedido por vez: o segundo desiste, em vez de deixar o primeiro sem resposta.
	if (passwordAnswer.value) return Promise.resolve(false)
	const opener = document.activeElement as HTMLElement | null
	return new Promise((resolve) => {
		passwordAnswer.value = (confirmed) => {
			resolve(confirmed)
			// Devolve o foco a quem abriu, depois que o diálogo desmonta e a armadilha de foco dele termina.
			void nextTick(() => setTimeout(() => opener?.focus()))
		}
	})
}
function answerPassword(confirmed: boolean) {
	const answer = passwordAnswer.value
	passwordAnswer.value = null
	answer?.(confirmed)
}

async function saveDisplayName() {
	if (brandingBusy.value) return
	brandingBusy.value = true
	brandingError.value = ''
	try {
		await confirmPassword(askPassword)
		await axios.post(generateUrl('/apps/cloudwarden/settings/display-name'), { name: displayName.value })
		// Reload the core menu and admin section along with the app title.
		window.location.reload()
	} catch (e) {
		if (e instanceof PasswordConfirmationCancelled) return
		// Only a 400 means the name was rejected; anything else must not blame the input.
		brandingError.value = (e as { response?: { status?: number } } | null)?.response?.status === 400 ? 'invalid' : 'failed'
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
const selectedModeUnavailable = computed(() => (authMode.value === 'sso' && !ssoConfigured.value) || (authMode.value === 'provisioning' && !provisioningConfigured.value))

async function saveProvisioning() {
	if (provisioningBusy.value) return
	provisioningBusy.value = true
	provisioningStatus.value = 'idle'
	try {
		await confirmPassword(askPassword)
		const response = await axios.post<{ mode: AuthenticationMode }>(generateUrl('/apps/cloudwarden/settings/authentication-mode'), { mode: authMode.value })
		authMode.value = response.data.mode
		provisioningStatus.value = 'ok'
	} catch (e) {
		if (!(e instanceof PasswordConfirmationCancelled)) provisioningStatus.value = 'error'
	} finally {
		provisioningBusy.value = false
	}
}
const quickUnlock = ref(initial.quickUnlock ?? true)
const quickUnlockBusy = ref(false)
const quickUnlockStatus = ref<'idle' | 'ok' | 'error'>('idle')

/**
 * O checkbox nativo já mudou quando isto roda: o valor acompanha na hora e volta se não for salvo, senão o leitor de
 * tela anunciaria outro estado.
 */
async function saveQuickUnlock(enabled: boolean) {
	const previous = quickUnlock.value
	quickUnlock.value = enabled
	if (quickUnlockBusy.value) {
		await nextTick()
		quickUnlock.value = previous
		return
	}
	quickUnlockBusy.value = true
	quickUnlockStatus.value = 'idle'
	try {
		await confirmPassword(askPassword)
		const response = await axios.post<{ enabled: boolean }>(generateUrl('/apps/cloudwarden/settings/quick-unlock'), { enabled })
		quickUnlock.value = response.data.enabled
		quickUnlockStatus.value = 'ok'
	} catch (e) {
		quickUnlock.value = previous
		if (!(e instanceof PasswordConfirmationCancelled)) quickUnlockStatus.value = 'error'
	} finally {
		quickUnlockBusy.value = false
	}
}

const debug = initial.debug
const valid = ref(initial.valid)
const busy = ref(false)
const status = ref<'idle' | 'ok' | 'error'>('idle')
const message = ref('')
const helper = t('cloudwarden', 'HTTPS address of your Vaultwarden, reachable from the Nextcloud server. Leave empty to disable.')

async function save() {
	if (busy.value) return // não desabilita os controles: o foco do teclado não se perde
	busy.value = true
	status.value = 'idle'
	try {
		await confirmPassword(askPassword) // trocar a URL redireciona o hash de autenticação de todos os usuários: pede a senha do admin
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
			: res ? t('cloudwarden', 'Could not save.') : (e instanceof Error && e.message ? e.message : t('cloudwarden', 'Could not save.'))
	} finally {
		busy.value = false
	}
}
</script>

<style scoped>
.provisioning-settings, .quick-unlock-settings { margin-top: 24px; }
.branding-settings { margin-bottom: 24px; }
.quick-unlock-help { margin: 0; color: var(--color-text-maxcontrast); }
.mode-setup summary { cursor: pointer; }
/* A custom display name may have no spaces. */
:deep(.settings-section__name) { overflow-wrap: anywhere; min-width: 0; }
.cloudwarden-admin { display: flex; flex-direction: column; gap: 12px; max-width: 520px; }
</style>
