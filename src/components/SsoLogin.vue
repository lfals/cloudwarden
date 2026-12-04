<!--
  SPDX-FileCopyrightText: 2026 Vitor Mattos
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<form :aria-busy="busy" @submit.prevent="submit">
		<NcTextField :model-value="email" :label="t('cloudwarden', 'E-mail')" type="email" readonly />
		<p v-if="phase === 'start'">{{ t('cloudwarden', 'Entre com sua conta institucional para autenticar no Vaultwarden.') }}</p>
		<template v-if="phase === 'totp'">
			<p>{{ t('cloudwarden', 'Informe o código de 6 dígitos do seu app autenticador.') }}</p>
			<NcTextField v-model="totp" :label="t('cloudwarden', 'Código de verificação')" autocomplete="one-time-code" inputmode="numeric" :disabled="busy" required />
		</template>
		<template v-if="phase === 'create' || phase === 'unlock'">
			<p v-if="phase === 'create'">{{ t('cloudwarden', 'Escolha uma senha mestra longa e exclusiva, com pelo menos 16 caracteres. Uma frase de cinco palavras aleatórias é uma boa opção. Memorize-a: o administrador não pode recuperar sua senha mestra nem o conteúdo do cofre.') }}</p>
			<p v-else>{{ t('cloudwarden', 'Informe sua senha mestra para desbloquear.') }}</p>
			<NcPasswordField v-model="password" :label="t('cloudwarden', 'Senha mestra')" :autocomplete="phase === 'create' ? 'new-password' : 'current-password'" :disabled="busy" required />
			<NcPasswordField v-if="phase === 'create'" v-model="confirmation" :label="t('cloudwarden', 'Confirme a senha mestra')" autocomplete="new-password" :disabled="busy" required />
		</template>
		<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
		<NcButton type="submit" variant="primary" wide :disabled="busy">
			<template v-if="busy" #icon><NcLoadingIcon :size="20" /></template>
			{{ phase === 'start' ? t('cloudwarden', 'Entrar com SSO') : phase === 'totp' ? t('cloudwarden', 'Verificar') : phase === 'create' ? t('cloudwarden', 'Confirmar e criar meu cofre') : t('cloudwarden', 'Desbloquear') }}
		</NcButton>
		<NcButton v-if="phase !== 'start'" variant="tertiary" wide :disabled="busy" @click="reset">{{ t('cloudwarden', 'Voltar') }}</NcButton>
		<a :href="vaultUrl" target="_blank" rel="noopener noreferrer">{{ t('cloudwarden', 'Abrir o cofre web oficial') }}</a>
	</form>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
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

const props = defineProps<{ email: string; vaultUrl: string }>()
const session = useSession()
const phase = ref<'start' | 'totp' | 'create' | 'unlock'>('start')
const busy = ref(false)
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
	busy.value = false
	clearSsoAttempt()
	if (!session.unlocked) session.lock()
}

function expireAt(time: number) {
	clearTimeout(timer)
	timer = setTimeout(() => {
		reset()
		error.value = t('cloudwarden', 'A sessão SSO expirou. Inicie novamente.')
	}, Math.max(0, time - Date.now()))
}

async function exchange() {
	if (!callback || callback.expires <= Date.now()) {
		reset()
		error.value = t('cloudwarden', 'A sessão SSO expirou. Inicie novamente.')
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
			error.value = t('cloudwarden', 'A conta autenticada não corresponde ao e-mail institucional.')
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
			error.value = t('cloudwarden', 'Código inválido ou expirado. Tente o próximo código do app.')
		} else {
			reset()
			error.value = e instanceof TwoFactorRequiredError
				? t('cloudwarden', 'Este segundo fator SSO ainda não é suportado. Use o cofre web oficial.')
				: t('cloudwarden', 'Não foi possível autenticar via SSO. Verifique a configuração ou tente novamente.')
		}
	} finally {
		if (gen === generation) busy.value = false
	}
}

async function submit() {
	if (busy.value) return
	if (phase.value === 'totp') {
		if (!/^\d{6}$/.test(totp.value.trim())) {
			error.value = t('cloudwarden', 'Informe o código numérico de 6 dígitos.')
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
			if (gen === generation) error.value = t('cloudwarden', 'Não foi possível autenticar via SSO. Verifique a configuração ou tente novamente.')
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
				error.value = t('cloudwarden', 'A senha mestra precisa ter pelo menos 16 caracteres e coincidir com a confirmação.')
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
			error.value = t('cloudwarden', 'O cofre foi criado. Entre novamente com SSO para desbloqueá-lo.')
		} else if (phase.value === 'create') {
			reset()
			error.value = t('cloudwarden', 'Não foi possível criar o cofre. Inicie novamente o SSO.')
		} else {
			error.value = t('cloudwarden', 'Não foi possível desbloquear o cofre. Verifique a senha mestra.')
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
			expireAt(callback.expires)
			void exchange()
		}
	} catch {
		reset()
		error.value = t('cloudwarden', 'A sessão SSO expirou. Inicie novamente.')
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
