<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcContent app-name="cofre">
		<NcAppContent>
			<div class="cofre">
				<h2>Cofre</h2>
				<form v-if="!session.unlocked" @submit.prevent="submit">
					<NcTextField v-model="email" label="E-mail" type="email" autocomplete="username" />
					<NcPasswordField v-model="password" label="Senha mestra" autocomplete="current-password" />
					<NcButton type="submit" variant="primary" :disabled="busy">Desbloquear</NcButton>
					<p v-if="error" class="error" role="alert">{{ error }}</p>
				</form>
				<div v-else>
					<p>{{ session.itemCount }} itens sincronizados.</p>
					<NcButton @click="session.lock()">Bloquear</NcButton>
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
		error.value = e instanceof Error ? e.message : 'Falha no login'
	} finally {
		busy.value = false
	}
}
</script>

<style scoped>
.cofre { max-width: 360px; margin: 48px auto; display: flex; flex-direction: column; gap: 12px; }
.error { color: var(--color-error-text); }
</style>
