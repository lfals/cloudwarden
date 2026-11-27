<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcContent app-name="cofre">
		<NcAppContent>
			<div class="cofre-page">
			<div class="cofre">
				<h2>Cofre</h2>
				<form v-if="!session.unlocked" @submit.prevent="submit">
					<NcTextField v-model="email" label="E-mail" type="email" autocomplete="username" />
					<NcPasswordField v-model="password" label="Senha mestra" autocomplete="current-password" />
					<NcButton type="submit" variant="primary" wide :disabled="busy">Desbloquear</NcButton>
					<p v-if="error" class="error" role="alert">{{ error }}</p>
				</form>
				<div v-else class="unlocked">
					<p>{{ session.itemCount }} itens sincronizados.</p>
					<NcButton wide @click="session.lock()">Bloquear</NcButton>
				</div>
			</div>
			</div>
		</NcAppContent>
	</NcContent>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import NcContent from '@nextcloud/vue/components/NcContent'
import NcAppContent from '@nextcloud/vue/components/NcAppContent'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcTextField from '@nextcloud/vue/components/NcTextField'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import { useSession } from './stores/session'

const session = useSession()
const email = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')

async function submit() {
	busy.value = true
	error.value = ''
	try {
		await session.login(email.value, password.value)
		password.value = ''
	} catch (e) {
		const status = (e as { response?: { status?: number } })?.response?.status
		error.value = status === 400 ? 'E-mail ou senha mestra incorretos.'
			: status === 429 ? 'Muitas tentativas. Aguarde um instante.'
			: e instanceof Error && !status ? e.message : 'Não foi possível entrar. Tente novamente.'
	} finally {
		busy.value = false
	}
}
</script>

<style scoped>
.cofre-page { display: flex; justify-content: center; align-items: flex-start; box-sizing: border-box; width: 100%; min-height: 100%; padding: 10vh 16px 16px; }
.cofre { box-sizing: border-box; width: 100%; max-width: 400px; display: flex; flex-direction: column; gap: 12px; padding: 24px; background: var(--color-main-background); color: var(--color-main-text); border-radius: var(--border-radius-large); box-shadow: 0 2px 12px var(--color-box-shadow); }
.cofre h2 { margin: 0 0 4px; }
.cofre form, .cofre .unlocked { display: flex; flex-direction: column; gap: 12px; }
.cofre p { margin: 0; }
.error { color: var(--color-error-text); margin: 0; }
</style>
