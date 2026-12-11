<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcContent app-name="cloudwarden" :class="{ 'cloudwarden-locked': !session.unlocked }">
		<NcAppContent>
			<VaultView v-if="session.unlocked" :display-name="displayName" @lock="lock" />
			<div v-else class="cloudwarden-page">
				<div class="cloudwarden">
					<h1>{{ displayName }}</h1>

					<!-- Só aparece quando este navegador tem um registro de desbloqueio rápido; vale também com SSO_ONLY. -->
					<NcNoteCard v-if="session.quickDisabled && !needsCode && !ssoActive" type="warning" show-alert>{{ t('cloudwarden', 'Quick unlock disabled; use your master password.') }}</NcNoteCard>
					<!-- Como no Bitwarden: primeiro a passkey, "ou", e a senha mestra atrás de um botão. Aberto o formulário, a passkey passa para baixo dele. -->
					<div v-if="showQuick && !showForm" class="quick">
						<NcButton ref="quickButton" wide variant="primary" :disabled="locked || !quickRecord" @click="quickUnlock">
							<template v-if="quickBusy" #icon>
								<NcLoadingIcon :size="20" />
							</template>
							{{ quickBusy ? t('cloudwarden', 'Unlocking…') : t('cloudwarden', 'Unlock with Touch ID or passkey') }}
						</NcButton>
					</div>
					<!-- A região viva existe antes do texto, para o leitor de tela anunciar a mudança. -->
					<p class="hint quick-status" role="status">{{ quickStatus }}</p>
					<NcNoteCard v-if="quickError" type="error" show-alert>{{ quickError }}</NcNoteCard>
					<template v-if="showQuick && !showForm">
						<p class="or">{{ t('cloudwarden', 'or') }}</p>
						<NcButton v-if="!ssoOnly" class="wrapping" wide variant="secondary" :disabled="locked" @click="choosePassword">{{ t('cloudwarden', 'Unlock with master password') }}</NcButton>
					</template>

					<RegistrationView v-if="mode === 'create'" :email="email" @created="created" />
					<NcNoteCard v-else-if="ssoOnlyWithoutEmail" type="warning">{{ t('cloudwarden', 'Single sign-on needs a valid managed institutional email. Ask your administrator to set one on your account.') }}</NcNoteCard>
					<form v-else-if="!ssoOnly" v-show="showForm && !ssoActive" :aria-busy="busy" @submit.prevent="submit" @input="keepForm" @keydown="keepForm" @keyup.tab="keepForm" @pointerdown="keepForm">
						<!-- Sem criação possível o login convencional continua disponível: o desbloqueio não depende da credencial administrativa. -->
						<NcNoteCard v-if="mode === 'missing_email'" type="warning">{{ t('cloudwarden', 'To create a new vault, ask your administrator for a valid managed institutional email. If you already have a vault, sign in as usual.') }}</NcNoteCard>
						<NcNoteCard v-else-if="mode === 'unavailable'" type="warning">{{ t('cloudwarden', 'Could not check whether you already have a vault. If you do, sign in as usual; to create a new one, reload the page or contact your administrator.') }}</NcNoteCard>
						<template v-if="!needsCode">
							<!-- Os avisos do desbloqueio rápido já pedem a senha mestra: a dica não se repete embaixo deles. -->
							<p v-if="!quickStatus && !session.quickDisabled" class="hint">{{ t('cloudwarden', 'Enter your master password to unlock.') }}</p>
							<NcTextField
								ref="emailField"
								v-model="email"
								:label="t('cloudwarden', 'Email')"
								type="email"
								autocomplete="username"
								autocapitalize="off"
								spellcheck="false"
								required
								:disabled="locked"
								:readonly="mode === 'login'"
								:error="hasError"
								@update:model-value="typed" />
							<NcPasswordField
								ref="passwordField"
								v-model="password"
								:label="t('cloudwarden', 'Master password')"
								autocomplete="current-password"
								required
								:disabled="locked"
								:error="hasError"
								@update:model-value="typed" />
							<NcCheckboxRadioSwitch v-model="rememberEmail" :disabled="locked">{{ t('cloudwarden', 'Remember email on this device') }}</NcCheckboxRadioSwitch>
						</template>
						<template v-else>
							<p class="hint" role="status">{{ codeHint }}</p>
							<NcTextField
								ref="codeField"
								v-model="code"
								:label="t('cloudwarden', 'Verification code')"
								inputmode="numeric"
								autocomplete="one-time-code"
								spellcheck="false"
								required
								:disabled="locked"
								:error="hasError"
								@update:model-value="error = ''" />
							<NcCheckboxRadioSwitch v-model="remember" :disabled="locked">{{ t('cloudwarden', 'Remember this device for 30 days') }}</NcCheckboxRadioSwitch>
							<NcButton v-if="method === 1" wide variant="secondary" :disabled="locked" @click="requestEmailCode">{{ t('cloudwarden', 'Resend code by email') }}</NcButton>
							<NcButton v-if="method === 0 && providers.includes(1)" wide variant="secondary" :disabled="locked" @click="requestEmailCode">{{ t('cloudwarden', 'Receive the code by email') }}</NcButton>
							<NcButton v-if="method === 1 && providers.includes(0)" wide variant="secondary" :disabled="locked" @click="useAuthenticator">{{ t('cloudwarden', 'Use the authenticator app') }}</NcButton>
						</template>
						<NcNoteCard v-if="error" type="error" show-alert>{{ error }}</NcNoteCard>
						<NcButton type="submit" variant="primary" wide :disabled="locked">
							<template v-if="busy" #icon>
								<NcLoadingIcon :size="20" />
							</template>
							{{ busy ? t('cloudwarden', 'Unlocking…') : needsCode ? t('cloudwarden', 'Verify') : t('cloudwarden', 'Unlock') }}
						</NcButton>
						<NcButton v-if="needsCode" wide variant="tertiary" :disabled="locked" @click="cancelCode">{{ t('cloudwarden', 'Back') }}</NcButton>
					</form>
					<template v-if="showQuick && showForm">
						<p class="or">{{ t('cloudwarden', 'or') }}</p>
						<NcButton ref="quickButton" class="wrapping" wide variant="secondary" :disabled="locked || !quickRecord" @click="quickUnlock">
							<template v-if="quickBusy" #icon>
								<NcLoadingIcon :size="20" />
							</template>
							{{ quickBusy ? t('cloudwarden', 'Unlocking…') : t('cloudwarden', 'Unlock with Touch ID or passkey') }}
						</NcButton>
					</template>
					<!-- Com o login convencional na tela o SSO usa o e-mail do Nextcloud; sozinho (SSO_ONLY) ele vem preenchido e editável. -->
					<SsoLogin v-if="mode === 'sso' && initial.vaultUrl"
						ref="sso"
						v-show="!needsCode"
						:email="initial.email"
						:vault-url="initial.vaultUrl"
						:only="ssoOnly"
						:secondary="showQuick"
						:disabled="busy || quickBusy"
						@active="ssoActive = $event"
						@typed="typed"
						@redirecting="leaveForSso" />
				</div>
			</div>
		</NcAppContent>
	</NcContent>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '@nextcloud/l10n'
import { loadState } from '@nextcloud/initial-state'
import NcContent from '@nextcloud/vue/components/NcContent'
import NcAppContent from '@nextcloud/vue/components/NcAppContent'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import VaultView from './components/VaultView.vue'
import RegistrationView from './components/RegistrationView.vue'
import SsoLogin from './components/SsoLogin.vue'
import { clearSsoAttempt } from './api/ssoFlow'
import { LoginCancelledError, QuickUnlockDisabledError, TwoFactorInvalidError, TwoFactorRequiredError } from './api/errors'
import { isPromptDismissed } from './api/passkey'
import type { QuickRecord } from './api/quickUnlockStore'
import { useSession } from './stores/session'
import { startInactivityLock } from './stores/autolock'
import { clearRememberedEmail, getRememberedEmail, pickInitialEmail, setRememberedEmail } from './api/rememberEmail'
import { normalizeEmail } from './crypto/kdf'

const session = useSession()
const displayName = loadState<string>('cloudwarden', 'displayName', t('cloudwarden', 'Cloudwarden'))
// Contas gerenciadas (cadastro integrado) usam o e-mail institucional e não o lembrado neste dispositivo.
// No modo SSO o formulário convencional segue livre: o cofre da pessoa pode ter outro e-mail.
const initial = loadState<{ email: string; mode?: 'create' | 'login' | 'missing_email' | 'unavailable' | 'disabled' | 'sso'; vaultUrl?: string; ssoOnly?: boolean }>('cloudwarden', 'login', { email: '' })
const mode = ref(initial.mode)
if (initial.mode !== 'sso') clearSsoAttempt()
// SSO_ONLY no Vaultwarden: o login por senha seria recusado, então o formulário nem aparece.
const ssoOnly = initial.mode === 'sso' && Boolean(initial.vaultUrl) && initial.ssoOnly === true
const ssoOnlyWithoutEmail = initial.mode === 'missing_email' && initial.ssoOnly === true
const managed = initial.mode === 'create' || initial.mode === 'login'
const rememberedEmail = getRememberedEmail()
// Prioridade (login convencional): e-mail lembrado neste dispositivo > e-mail do Nextcloud > vazio.
const email = ref(managed ? initial.email : pickInitialEmail(rememberedEmail, initial.email))
const rememberEmail = ref(rememberedEmail !== null)
const password = ref('')
const busy = ref(false)
const ssoActive = ref(false)
const ssoRedirecting = ref(false)
const sso = ref<{ clearError: () => void; focus: () => void } | null>(null)
const quickBusy = ref(false)
const locked = computed(() => busy.value || quickBusy.value || ssoRedirecting.value)
const error = ref('')
const hasError = computed(() => error.value !== '')
const code = ref('')
// Segundo fator: 0 = app autenticador, 1 = e-mail. `providers` são os métodos que a conta tem.
const method = ref<0 | 1>(0)
const providers = ref<number[]>([])
const emailHint = ref('')
const emailSentNow = ref(false)
const remember = ref(false)
const codeHint = computed(() => {
	if (method.value === 0) return t('cloudwarden', 'Enter the 6-digit code from your authenticator app.')
	if (!emailHint.value) return t('cloudwarden', 'We sent a 6-digit code to your email. Enter it below.')
	return emailSentNow.value
		? t('cloudwarden', 'We sent a new code to {email}. Enter it below.', { email: emailHint.value })
		: t('cloudwarden', 'We sent a 6-digit code to {email}. Enter it below.', { email: emailHint.value })
})
const emailField = ref<{ focus?: () => void } | null>(null)
const passwordField = ref<{ focus?: () => void } | null>(null)
const codeField = ref<{ focus?: () => void } | null>(null)

/** Ao abrir e ao bloquear (e, achado um registro, o foco passa ao botão do desbloqueio rápido): com o e-mail já preenchido o foco vai para a senha mestra; sem e-mail, para o e-mail. */
// Com o formulário recolhido atrás do desbloqueio rápido, o foco vai para o botão da passkey.
function focusLogin() {
	if (showQuick.value && !showForm.value && !session.quickDisabled) quickButton.value?.$el?.focus() // no SSO_ONLY, invalidado vai para o SSO
	else if (ssoOnly) sso.value?.focus()
	else (email.value.trim() ? passwordField : emailField).value?.focus?.()
}

onMounted(focusLogin)

/** Indo para o provedor: a senha digitada no formulário convencional não fica para trás. */
async function leaveForSso(value: boolean) {
	ssoRedirecting.value = value
	if (value) {
		password.value = ''
		error.value = ''
		return
	}
	// A ida ao provedor não aconteceu: o botão focado foi desabilitado, devolve o foco ao formulário.
	await nextTick()
	focusLogin()
}

// Voltar do passo do SSO devolve o foco ao formulário convencional, já visível.
watch(ssoActive, async (value) => {
	if (value) return
	await nextTick()
	focusLogin()
})

/** Só chamada depois de um login bem-sucedido: grava o e-mail se a opção está marcada, senão apaga o valor antigo. */
function persistEmail() {
	if (rememberEmail.value) setRememberedEmail(normalizeEmail(email.value))
	else clearRememberedEmail()
}

// Desbloqueio rápido: procura o registro deste dispositivo para o e-mail na tela (com a conta gerenciada, só o dele).
const quickRecord = ref<QuickRecord | null>(null)
const quickError = ref('')
const quickStatus = ref('')
const quickButton = ref<{ $el?: HTMLElement } | null>(null)
const needsCode = ref(false)
const showQuick = computed(() => quickRecord.value !== null && mode.value !== 'create' && !ssoOnlyWithoutEmail && !needsCode.value && !ssoActive.value)
// Sem desbloqueio rápido o formulário aparece direto; com ele, só depois do botão (ou se já há algo digitado).
const passwordChosen = ref(false)
const showForm = computed(() => !ssoOnly && (!showQuick.value || session.quickDisabled || passwordChosen.value || password.value !== ''))
let lookup = 0
let screenOpened = true // a tela de bloqueio acabou de abrir: o registro achado recebe o foco
let autoPending = true // a tentativa automática só vale ao abrir o app, nunca depois de um bloqueio
async function findQuickUnlock() {
	const my = ++lookup
	const found = session.unlocked ? null : await session.quickUnlockFor(email.value, mode.value === 'login')
	if (my !== lookup) return
	quickRecord.value = found
	if (session.unlocked) {
		screenOpened = true
		autoPending = false
		return
	}
	const opened = screenOpened
	const auto = autoPending && found?.auto === true
	screenOpened = false
	autoPending = false
	await nextTick()
	if (!opened || locked.value || password.value) return // quem já está digitando não é interrompido
	if (!showQuick.value || session.quickDisabled) { // um registro invalidado nunca leva à passkey de outra conta
		if (session.quickDisabled) focusLogin() // bloqueio por token recusado no meio da sessão: o foco não fica no body
		return
	}
	quickButton.value?.$el?.focus()
	if (auto && document.visibilityState === 'visible') await quickUnlock()
}
watch([email, () => session.unlocked, mode], () => { void findQuickUnlock() }, { immediate: true })

/** Quem começou a digitar não perde o foco nem recebe um pedido de passkey. */
function typed() {
	error.value = ''
	quickStatus.value = ''
	screenOpened = false
	autoPending = false
}

/** Quem já está no formulário (clique, teclado ou preenchimento) não o vê recolher quando um registro é achado. */
function keepForm() {
	passwordChosen.value = true
	screenOpened = false
	autoPending = false
}

async function choosePassword() {
	keepForm()
	typed()
	quickError.value = ''
	await nextTick()
	focusLogin()
}

async function quickUnlock() {
	const record = quickRecord.value
	if (!record || locked.value) return
	quickBusy.value = true
	quickError.value = ''
	quickStatus.value = ''
	error.value = ''
	if (session.quickDisabled) passwordChosen.value = true // o formulário aberto pelo aviso não recolhe numa nova tentativa
	session.quickDisabled = false
	sso.value?.clearError()
	try {
		await session.unlockWithPasskey(record)
		resetForm()
	} catch (e) {
		if (e instanceof LoginCancelledError) return
		const status = (e as { response?: { status?: number } })?.response?.status
		if (isPromptDismissed(e)) {
			// O WebAuthn não diz se a pessoa cancelou ou se a credencial não existe mais; por isso o registro fica.
			quickStatus.value = t('cloudwarden', 'Passkey not used. Try again or use your master password. If the passkey was removed from your device, sign in with the master password and disable quick unlock in the settings.')
		} else if (!(e instanceof QuickUnlockDisabledError)) { // esse já tem o aviso próprio
			quickError.value = status === 429 ? t('cloudwarden', 'Too many attempts. Please wait a moment.')
				: t('cloudwarden', 'Could not unlock with the passkey.')
		}
		await findQuickUnlock() // um registro invalidado já foi apagado
	} finally {
		quickBusy.value = false
	}
	if (!session.unlocked) {
		await nextTick()
		if (quickRecord.value && !session.quickDisabled) quickButton.value?.$el?.focus()
		else focusLogin()
	}
}

// Auto-lock por inatividade (15 min) enquanto o cofre estiver desbloqueado.
let stopIdle: (() => void) | undefined
watch(() => session.unlocked, (unlocked) => {
	if (unlocked) passwordChosen.value = false // o próximo bloqueio volta aos dois botões
	stopIdle?.()
	stopIdle = unlocked ? startInactivityLock(() => { void lock() }) : undefined
}, { immediate: true })
onBeforeUnmount(() => stopIdle?.())

let attemptSeq = 0
let activeAttempt = 0 // só a tentativa ativa mexe no formulário; as canceladas são descartadas em silêncio
const CODE_ABANDON_MS = 5 * 60_000
let abandonTimer: ReturnType<typeof setTimeout> | undefined
// Quem abandona o passo do código não deixa a senha mestra na memória indefinidamente.
watch(needsCode, (on) => {
	clearTimeout(abandonTimer)
	if (on) abandonTimer = setTimeout(() => { void cancelCode() }, CODE_ABANDON_MS)
})
onBeforeUnmount(() => {
	clearTimeout(abandonTimer)
	activeAttempt = 0
	if (busy.value || quickBusy.value) session.lock() // cancela um login em andamento
	resetForm()
})

async function created(masterPassword: string) {
	mode.value = 'login'
	password.value = masterPassword
	await submit()
}

async function submit() {
	if (quickBusy.value) return
	quickError.value = ''
	quickStatus.value = ''
	if (ssoRedirecting.value) return // Enter no campo enviaria o formulário mesmo com o botão desabilitado
	sso.value?.clearError()
	let normalized: string | undefined
	if (needsCode.value) {
		normalized = code.value.replace(/\s+/g, '') // aceita "123 456", como os apps autenticadores exibem
		if (!/^\d{6,8}$/.test(normalized)) {
			error.value = t('cloudwarden', 'Enter the 6-digit numeric code.')
			return
		}
	}
	busy.value = true
	error.value = ''
	const my = ++attemptSeq
	activeAttempt = my
	try {
		await session.login(email.value, password.value, normalized === undefined ? undefined : { provider: method.value, code: normalized, remember: remember.value })
		persistEmail()
		resetForm()
	} catch (e) {
		if (e instanceof LoginCancelledError || my !== activeAttempt) {
			return // o formulário foi reiniciado (abandono) durante a tentativa: nada a mostrar
		} else if (e instanceof TwoFactorRequiredError && !needsCode.value) {
			needsCode.value = true // mantém e-mail e senha em memória só para reenviar com o código
			providers.value = e.providers
			emailHint.value = e.emailHint
			emailSentNow.value = false
			method.value = e.emailSent || !e.providers.includes(0) ? 1 : 0
		} else if (e instanceof TwoFactorInvalidError) {
			error.value = method.value === 1
				? t('cloudwarden', 'Invalid or expired code. Request a new code by email.')
				: t('cloudwarden', 'Invalid or expired code. Try the next code from the app.')
			code.value = ''
		} else {
			const ax = e as { isAxiosError?: boolean; response?: { status?: number } }
			const status = ax?.response?.status
			const resetStep = status === 400 && needsCode.value // senha deixou de valer entre os passos
			if (resetStep) resetForm() // volta ao início SEM reter senha nem código anteriores
			error.value = status === 400 ? t('cloudwarden', 'Incorrect email or master password.')
				: status === 429 ? t('cloudwarden', 'Too many attempts. Please wait a moment.')
				// Mensagens do próprio app já são traduzidas; erros de rede do axios vêm em inglês.
				: e instanceof Error && !ax?.isAxiosError ? e.message : t('cloudwarden', 'Could not sign in. Please try again.')
		}
	} finally {
		if (activeAttempt === my) busy.value = false // uma tentativa cancelada não mexe no estado de uma nova
	}
	// Com o campo já habilitado (busy=false) o foco funciona; antes, o input desabilitado o ignorava.
	if (!session.unlocked && activeAttempt === my) {
		await nextTick()
		;(needsCode.value ? codeField : mode.value === 'login' ? passwordField : emailField).value?.focus?.()
	}
}

/** Pede ao servidor que envie (ou reenvie) o código por e-mail e passa a esperar esse código. */
async function requestEmailCode() {
	busy.value = true
	error.value = ''
	const my = ++attemptSeq
	activeAttempt = my
	try {
		await session.login(email.value, password.value, { provider: 1, code: '' })
		persistEmail()
		resetForm() // não deveria acontecer (a conta pede 2FA), mas se o servidor desbloqueou, não há o que mostrar
	} catch (e) {
		if (e instanceof LoginCancelledError || my !== activeAttempt) return
		if (e instanceof TwoFactorRequiredError && e.emailSent) {
			method.value = 1
			emailHint.value = e.emailHint || emailHint.value
			emailSentNow.value = true
			code.value = ''
		} else {
			const status = (e as { response?: { status?: number } })?.response?.status
			error.value = status === 429 ? t('cloudwarden', 'Too many attempts. Please wait a moment.')
				: status === 400 ? t('cloudwarden', 'Incorrect email or master password.')
				: t('cloudwarden', 'Could not send the code. Please try again.')
		}
	} finally {
		if (activeAttempt === my) busy.value = false
	}
	if (!session.unlocked && activeAttempt === my) {
		await nextTick()
		codeField.value?.focus?.()
	}
}

function useAuthenticator() {
	method.value = 0
	error.value = ''
	code.value = ''
	void nextTick(() => codeField.value?.focus?.())
}

function resetForm() {
	password.value = ''
	code.value = ''
	needsCode.value = false
	error.value = ''
	method.value = 0
	providers.value = []
	emailHint.value = ''
	emailSentNow.value = false
	remember.value = false
}

async function cancelCode() {
	activeAttempt = 0 // descarta o resultado da tentativa em andamento
	if (busy.value) { session.lock(); busy.value = false } // cancela o login e libera o formulário já
	resetForm() // descarta a senha digitada ao desistir do segundo fator
	await nextTick()
	// Conta gerenciada: o e-mail é fixo e só falta a senha; no login convencional, volta ao e-mail.
	;(mode.value === 'login' ? passwordField : emailField).value?.focus?.()
}

async function lock() {
	quickError.value = ''
	quickStatus.value = ''
	session.lock()
	await nextTick()
	focusLogin()
}
</script>

<style scoped>
.cloudwarden-page {
	display: flex;
	justify-content: center;
	align-items: flex-start;
	box-sizing: border-box;
	width: 100%;
	min-height: 100%;
	padding: clamp(24px, 10vh, 96px) 16px 24px;
}

.cloudwarden {
	box-sizing: border-box;
	width: 100%;
	max-width: 400px;
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 28px 24px;
	background: var(--color-main-background);
	color: var(--color-main-text);
	border: 1px solid var(--color-border);
	border-radius: var(--border-radius-large);
	box-shadow: 0 2px 12px var(--color-box-shadow);
}

.cloudwarden h1 {
	overflow-wrap: anywhere; /* a custom display name may have no spaces */
	margin: 0;
	font-size: 28px;
	font-weight: 600;
}

.cloudwarden form {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.cloudwarden p { margin: 0; }
.quick { display: flex; flex-direction: column; gap: 8px; margin-block: 8px; }
.quick :deep(.button-vue), .wrapping { height: auto; padding-block: 6px; }
.quick :deep(.button-vue__text), .wrapping :deep(.button-vue__text) { white-space: normal; } /* o rótulo quebra linha em telas estreitas, sem ser cortado */
.cloudwarden .or { text-align: center; color: var(--color-text-maxcontrast); }
.quick-status:empty { margin-top: -8px; } /* vazio, não ocupa o espaçamento do cartão */
.quick-status:not(:empty) { margin-bottom: 8px; } /* separa a mensagem do campo de e-mail */
.hint { color: var(--color-text-maxcontrast); }
.cloudwarden form .hint { margin-bottom: 4px; }
</style>

<style>
/* Deixa o papel de parede do Nextcloud visível atrás do cartão (sem véu escuro nem blur). */
#content-vue.app-cloudwarden.cloudwarden-locked,
.app-cloudwarden.cloudwarden-locked #app-content-vue {
	background: transparent;
	backdrop-filter: none;
}
</style>
