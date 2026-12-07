<!--
  SPDX-FileCopyrightText: 2026 Vitor Mattos
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<form :aria-busy="busy" @submit.prevent="submit">
		<!-- At rest SSO is only an alternative below the conventional form; it takes over the card once it is under way. -->
		<!-- At rest the error sits above the divider, so it does not split "or" from its button. -->
		<NcNoteCard v-if="error && !active" class="sso-note" type="error" show-alert>{{ error }}</NcNoteCard>
		<p v-if="!active" class="sso-divider">{{ t('cloudwarden', 'or') }}</p>
		<NcTextField v-else :model-value="email" :label="t('cloudwarden', 'Email')" type="email" readonly />
		<template v-if="phase === 'totp'">
			<p>{{ t('cloudwarden', 'Enter the 6-digit code from your authenticator app.') }}</p>
			<NcTextField v-model="totp" :label="t('cloudwarden', 'Verification code')" autocomplete="one-time-code" inputmode="numeric" :disabled="busy" required />
		</template>
		<template v-if="phase === 'create' || phase === 'unlock'">
			<p v-if="phase === 'create'">{{ t('cloudwarden', 'Choose a long, unique master password of at least 16 characters. A phrase of five random words is a good option. Memorize it: the administrator cannot recover your master password or the contents of your vault.') }}</p>
			<p v-else>{{ t('cloudwarden', 'Enter your master password to unlock.') }}</p>
			<NcPasswordField v-model="password" :label="t('cloudwarden', 'Master password')" :autocomplete="phase === 'create' ? 'new-password' : 'current-password'" :disabled="busy" required />
			<NcPasswordField v-if="phase === 'create'" v-model="confirmation" :label="t('cloudwarden', 'Confirm master password')" autocomplete="new-password" :disabled="busy" required />
		</template>
		<NcNoteCard v-if="error && active" type="error" show-alert>{{ error }}</NcNoteCard>
		<NcButton type="submit" :variant="active ? 'primary' : 'secondary'" wide :disabled="busy || disabled">
			<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
			{{ phase === 'start' ? t('cloudwarden', 'Use single sign-on') : phase === 'totp' ? t('cloudwarden', 'Verify') : phase === 'create' ? t('cloudwarden', 'Confirm and create my vault') : t('cloudwarden', 'Unlock') }}
		</NcButton>
		<NcButton v-if="phase !== 'start'" variant="tertiary" wide :disabled="busy" @click="reset">{{ t('cloudwarden', 'Back') }}</NcButton>
	</form>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import { beginSso, consumeSsoCallback, clearSsoAttempt, type SsoCallback } from '../api/ssoFlow'
import { ssoToken, ssoProfile, initializeSso } from '../api/proxyTransport'
import { pick } from '../api/endpoints'
import { TwoFactorRequiredError, TwoFactorInvalidError } from '../api/errors'
import { registrationKeys, validMasterPassword } from '../crypto/registration'
import { normalizeEmail } from '../crypto/kdf'
import { useSession } from '../stores/session'

const props = defineProps<{ email: string; vaultUrl: string; disabled?: boolean }>()
const emit = defineEmits<{ active: [value: boolean] }>()
const session = useSession()
const phase = ref<'start' | 'totp' | 'create' | 'unlock'>('start')
const busy = ref(false)
// Back from the identity provider, while the code is still being exchanged (phase is still 'start').
const returning = ref(false)
const active = computed(() => returning.value || phase.value !== 'start')
watch(active, (value) => emit('active', value))
const error = ref('')
const password = ref('')
const confirmation = ref('')
const totp = ref('')
let callback: SsoCallback | null = null
let response: Record<string, unknown> | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let controller = new AbortController()

function reset() {
	generation++
	controller.abort()
	controller = new AbortController()
	clearTimeout(timer)
	callback = null
	response = null
	password.value = ''
	confirmation.value = ''
	totp.value = ''
	error.value = ''
	phase.value = 'start'
	returning.value = false
	busy.value = false
	clearSsoAttempt()
	if (!session.unlocked) session.lock()
}

function expireAt(time: number) {
	clearTimeout(timer)
	timer = setTimeout(() => {
		reset()
		error.value = t('cloudwarden', 'The SSO session expired. Start again.')
	}, Math.max(0, time - Date.now()))
}

async function exchange() {
	if (!callback || callback.expires <= Date.now()) {
		reset()
		error.value = t('cloudwarden', 'The SSO session expired. Start again.')
		return
	}
	const gen = generation
	busy.value = true
	error.value = ''
	try {
		const result = await ssoToken(callback.code, callback.verifier, phase.value === 'totp' ? totp.value.trim() : undefined)
		if (gen !== generation) return
		const token = pick<string>(result, 'access_token')
		if (!token) throw new Error('Missing access token')
		const profile = await ssoProfile(token)
		if (gen !== generation) return
		if (normalizeEmail(pick<string>(profile, 'email') ?? '') !== props.email || pick(profile, 'emailVerified') !== true) {
			reset()
			error.value = t('cloudwarden', 'The authenticated account does not match the institutional email.')
			return
		}
		const options = pick<Record<string, unknown>>(result, 'UserDecryptionOptions') ?? {}
		const hasPassword = pick(options, 'HasMasterPassword')
		if (hasPassword !== true && hasPassword !== false) throw new Error('Unsupported SSO response')
		response = result
		callback = null
		phase.value = hasPassword ? 'unlock' : 'create'
		expireAt(Date.now() + 5 * 60_000)
	} catch (e) {
		if (gen !== generation) return
		if (e instanceof TwoFactorRequiredError && e.providers.includes(0)) {
			phase.value = 'totp'
			totp.value = ''
		} else if (e instanceof TwoFactorInvalidError) {
			totp.value = ''
			error.value = t('cloudwarden', 'Invalid or expired code. Try the next code from the app.')
		} else {
			reset()
			error.value = e instanceof TwoFactorRequiredError
				? t('cloudwarden', 'This SSO second factor is not supported yet. Use the official web vault.')
				: t('cloudwarden', 'Could not authenticate with SSO. Check the configuration or try again.')
		}
	} finally {
		if (gen === generation) busy.value = false
	}
}

async function submit() {
	if (busy.value) return
	if (phase.value === 'totp') {
		if (!/^\d{6}$/.test(totp.value.trim())) {
			error.value = t('cloudwarden', 'Enter the 6-digit numeric code.')
			return
		}
		await exchange()
		return
	}
	const gen = generation
	error.value = ''
	busy.value = true
	if (phase.value === 'start') {
		try {
			const url = await beginSso(props.vaultUrl, props.email)
			if (gen === generation) location.assign(url)
			else clearSsoAttempt()
		} catch {
			if (gen === generation) error.value = t('cloudwarden', 'Could not authenticate with SSO. Check the configuration or try again.')
		} finally {
			if (gen === generation) busy.value = false
		}
		return
	}
	let initialized = false
	try {
		if (!response) throw new Error('Missing SSO response')
		if (phase.value === 'create') {
			if (!validMasterPassword(password.value) || password.value !== confirmation.value) {
				error.value = t('cloudwarden', 'Your master password must have at least 16 characters and match the confirmation.')
				return
			}
			const token = pick<string>(response, 'access_token')
			if (!token) throw new Error('Missing access token')
			const keys = await registrationKeys(props.email, password.value, controller.signal)
			if (gen !== generation) return
			await initializeSso(token, keys, controller.signal)
			if (gen !== generation) return
			initialized = true
			response = { ...response, Key: keys.key, PrivateKey: keys.privateKey, Kdf: 1, KdfIterations: 3, KdfMemory: 64, KdfParallelism: 4 }
			phase.value = 'unlock'
		}
		await session.unlockSso(props.email, password.value, response)
	} catch {
		if (gen !== generation) return
		if (initialized) {
			reset()
			error.value = t('cloudwarden', 'Your vault was created. Use single sign-on again to unlock it.')
		} else if (phase.value === 'create') {
			reset()
			error.value = t('cloudwarden', 'Could not create the vault. Start SSO again.')
		} else {
			error.value = t('cloudwarden', 'Could not unlock the vault. Check the master password.')
		}
	} finally {
		if (gen === generation) {
			password.value = ''
			confirmation.value = ''
			busy.value = false
		}
	}
}

onMounted(() => {
	try {
		callback = consumeSsoCallback(props.vaultUrl, props.email)
		if (callback) {
			returning.value = true
			expireAt(callback.expires)
			void exchange()
		}
	} catch {
		reset()
		error.value = t('cloudwarden', 'The SSO session expired. Start again.')
	}
})
onBeforeUnmount(() => {
	generation++
	controller.abort()
	clearTimeout(timer)
	callback = null
	response = null
	password.value = ''
	confirmation.value = ''
	totp.value = ''
	if (!session.unlocked && busy.value) session.lock()
})
</script>

<style scoped>
/* The card gap above is half the form gap below: even out "or". */
/* The form gap already spaces the card; its own margin would leave a hole above "or". */
form > .sso-note { margin: 0; }
.sso-divider { margin-top: 8px; text-align: center; color: var(--color-text-maxcontrast); }
</style>
