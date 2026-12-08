<!--
  SPDX-FileCopyrightText: 2026 Vitor Mattos
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<form :aria-busy="busy" @submit.prevent="submit">
		<!-- At rest SSO is only an alternative below the conventional form; it takes over the card once it is under way. -->
		<!-- At rest the error sits above the divider, so it does not split "or" from its button. -->
		<NcNoteCard v-if="error && !active" class="sso-note" type="error" show-alert>{{ error }}</NcNoteCard>
		<p v-if="!active && !only" class="sso-divider">{{ t('cloudwarden', 'or') }}</p>
		<!-- SSO as the only sign-in: the person may say which vault account they expect the provider to return. -->
		<template v-else-if="!active">
			<p id="cloudwarden-sso-intro">{{ t('cloudwarden', 'Sign in with your institutional account to authenticate with Vaultwarden.') }}</p>
			<NcTextField v-model="account" :label="t('cloudwarden', 'Email')" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" required :disabled="busy || disabled" @update:model-value="error = ''; emit('typed')" />
		</template>
		<NcTextField v-else :model-value="account" :label="t('cloudwarden', 'Email')" type="email" readonly />
		<template v-if="phase === 'totp'">
			<p>{{ t('cloudwarden', 'Enter the 6-digit code from your authenticator app.') }}</p>
			<NcTextField ref="totpField" v-model="totp" :label="t('cloudwarden', 'Verification code')" autocomplete="one-time-code" inputmode="numeric" :disabled="busy" required />
		</template>
		<template v-if="phase === 'create' || phase === 'unlock'">
			<p v-if="phase === 'create'">{{ t('cloudwarden', 'Choose a long, unique master password of at least 16 characters. A phrase of five random words is a good option. Memorize it: the administrator cannot recover your master password or the contents of your vault.') }}</p>
			<p v-else>{{ t('cloudwarden', 'Enter your master password to unlock.') }}</p>
			<NcPasswordField ref="passwordField" v-model="password" :label="t('cloudwarden', 'Master password')" :autocomplete="phase === 'create' ? 'new-password' : 'current-password'" :disabled="busy" required />
			<NcPasswordField v-if="phase === 'create'" v-model="confirmation" :label="t('cloudwarden', 'Confirm master password')" autocomplete="new-password" :disabled="busy" required />
		</template>
		<NcNoteCard v-if="error && active" type="error" show-alert>{{ error }}</NcNoteCard>
		<NcButton ref="submitButton" type="submit" :variant="active || (only && !secondary) ? 'primary' : 'secondary'" wide :disabled="busy || disabled" :aria-describedby="only && !active ? 'cloudwarden-sso-intro' : undefined">
			<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
			{{ phase === 'start' ? t('cloudwarden', 'Use single sign-on') : phase === 'totp' ? t('cloudwarden', 'Verify') : phase === 'create' ? t('cloudwarden', 'Confirm and create my vault') : t('cloudwarden', 'Unlock') }}
		</NcButton>
		<NcButton v-if="phase !== 'start'" variant="tertiary" wide :disabled="busy" @click="reset">{{ t('cloudwarden', 'Back') }}</NcButton>
	</form>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import { beginSso, consumeSsoCallback, clearSsoAttempt, pendingSsoEmail, type SsoCallback } from '../api/ssoFlow'
import { ssoToken, ssoProfile, initializeSso } from '../api/proxyTransport'
import { pick } from '../api/endpoints'
import { TwoFactorRequiredError, TwoFactorInvalidError } from '../api/errors'
import { registrationKeys, validMasterPassword } from '../crypto/registration'
import { normalizeEmail } from '../crypto/kdf'
import { useSession } from '../stores/session'

const props = defineProps<{ email: string; vaultUrl: string; disabled?: boolean; only?: boolean; secondary?: boolean }>()
const emit = defineEmits<{ active: [value: boolean]; redirecting: [value: boolean]; typed: [] }>()
const session = useSession()
// The vault account expected back from the provider. Only editable when SSO is the only sign-in.
const account = ref(props.email)
const phase = ref<'start' | 'totp' | 'create' | 'unlock'>('start')
const busy = ref(false)
// Back from the identity provider, while the code is still being exchanged (phase is still 'start').
const returning = ref(false)
const active = computed(() => returning.value || phase.value !== 'start')
// Immediate: a new instance (after the vault is locked) must reset what the parent remembers from the previous one.
watch(active, (value) => emit('active', value), { immediate: true })
const error = ref('')
const password = ref('')
const confirmation = ref('')
const totp = ref('')
let callback: SsoCallback | null = null
let response: Record<string, unknown> | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let controller = new AbortController()
const totpField = ref<{ focus?: () => void } | null>(null)
const passwordField = ref<{ focus?: () => void } | null>(null)

// Once SSO owns the card, put the focus on the field of the current step (after it is enabled again).
watch([phase, busy], async () => {
	if (busy.value || phase.value === 'start') return
	await nextTick()
	;(phase.value === 'totp' ? totpField : passwordField).value?.focus?.()
})

/** The conventional form was submitted: an old SSO error no longer applies. */
function clearError() {
	error.value = ''
}
const submitButton = ref<{ $el?: HTMLElement } | null>(null)
/** With SSO as the only sign-in the e-mail comes filled in: the next action is this button. */
function focus() {
	submitButton.value?.$el?.focus()
}
defineExpose({ clearError, focus })

/** Back button of the browser restoring the page from its cache: the redirect is over. */
function restored(event: PageTransitionEvent) {
	if (event.persisted) stayed()
}

// The navigation may never leave the page (stopped by the user, empty response): do not stay locked forever.
const REDIRECT_TIMEOUT = 15_000
let redirectTimer: ReturnType<typeof setTimeout> | undefined

function stayed() {
	clearTimeout(redirectTimer)
	busy.value = false
	emit('redirecting', false)
}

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
	// Without a field on screen, no typed address may linger for the next attempt.
	if (!props.only) account.value = props.email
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
		if (normalizeEmail(pick<string>(profile, 'email') ?? '') !== account.value || pick(profile, 'emailVerified') !== true) {
			const institutional = account.value === props.email
			reset()
			error.value = institutional
				? t('cloudwarden', 'The authenticated account does not match the institutional email.')
				: t('cloudwarden', 'The authenticated account does not match the email you entered.')
			return
		}
		const options = pick<Record<string, unknown>>(result, 'UserDecryptionOptions') ?? {}
		const hasPassword = pick(options, 'HasMasterPassword')
		if (hasPassword !== true && hasPassword !== false) throw new Error('Unsupported SSO response')
		// The server only initializes a vault for the Nextcloud e-mail: do not ask for a new password in vain.
		if (!hasPassword && account.value !== props.email) {
			reset()
			error.value = t('cloudwarden', 'A new vault can only be created for your institutional email.')
			return
		}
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
			if (!(e instanceof TwoFactorRequiredError)) {
				error.value = t('cloudwarden', 'Could not authenticate with SSO. Check the configuration or try again.')
			} else {
				error.value = props.only
					? t('cloudwarden', 'This second factor does not work with single sign-on yet. Contact your administrator.')
					: t('cloudwarden', 'This second factor does not work with single sign-on yet. Try your email and master password.')
			}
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
		account.value = normalizeEmail(account.value)
		// Both forms stay locked until the browser leaves the page, so the two sign-ins never race.
		emit('redirecting', true)
		try {
			const url = await beginSso(props.vaultUrl, props.email, account.value)
			if (gen === generation) {
				location.assign(url)
				redirectTimer = setTimeout(stayed, REDIRECT_TIMEOUT)
			} else clearSsoAttempt()
		} catch {
			if (gen !== generation) return
			error.value = t('cloudwarden', 'Could not authenticate with SSO. Check the configuration or try again.')
			stayed()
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
			const keys = await registrationKeys(account.value, password.value, controller.signal)
			if (gen !== generation) return
			await initializeSso(token, keys, controller.signal)
			if (gen !== generation) return
			initialized = true
			response = { ...response, Key: keys.key, PrivateKey: keys.privateKey, Kdf: 1, KdfIterations: 3, KdfMemory: 64, KdfParallelism: 4 }
			phase.value = 'unlock'
		}
		await session.unlockSso(account.value, password.value, response)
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
	window.addEventListener('pageshow', restored)
	// Read before consuming: a refused or expired return must not silently swap the typed e-mail back.
	if (props.only) account.value = pendingSsoEmail(props.vaultUrl, props.email) ?? props.email
	try {
		callback = consumeSsoCallback(props.vaultUrl, props.email)
		if (callback) {
			account.value = callback.expected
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
	window.removeEventListener('pageshow', restored)
	clearTimeout(redirectTimer)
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
/* The note's own margin would leave a hole above "or". */
form > .sso-note { margin: 0; }
/* The card gap above the form is half the form gap: even out whatever comes first. */
form > .sso-note:first-child, .sso-divider:first-child { margin-top: 8px; }
.sso-divider { text-align: center; color: var(--color-text-maxcontrast); }
</style>
