<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div class="detail">
		<h2 ref="heading" tabindex="-1">{{ cipher.name }}</h2>
		<form v-if="cipher.reprompt && !verified && !cipher.unavailable" @submit.prevent="verify">
			<NcPasswordField v-model="password" :label="t('cofre', 'Confirme a senha mestra para abrir este item')" autocomplete="current-password" required :disabled="checking" />
			<NcButton type="submit" :disabled="checking || !password">{{ t('cofre', 'Confirmar') }}</NcButton>
			<NcNoteCard v-if="incorrect" type="error" show-alert>{{ t('cofre', 'Não foi possível confirmar a senha mestra.') }}</NcNoteCard>
		</form>
		<template v-else>
			<NcNoteCard v-if="cipher.readOnly" type="info">
				{{ t('cofre', 'Item da organização “{nome}”. Somente leitura nesta versão.', { nome: cipher.organizationName ?? '' }) }}
				<template v-if="collectionNames">{{ ' ' + t('cofre', 'Coleções: {lista}.', { lista: collectionNames }) }}</template>
			</NcNoteCard>
			<div v-if="!cipher.unavailable && !cipher.readOnly" class="detail__actions" role="group" :aria-label="t('cofre', 'Ações do item')">
				<template v-if="cipher.deletedDate === null">
					<NcButton v-if="!cipher.unavailable" variant="secondary" :disabled="busy" @click="$emit('edit')">{{ t('cofre', 'Editar') }}</NcButton>
					<NcButton v-if="!cipher.unavailable" variant="tertiary" :aria-pressed="cipher.favorite" :disabled="busy" @click="$emit('favorite')">{{ cipher.favorite ? t('cofre', '★ Favorito') : t('cofre', '☆ Favoritar') }}</NcButton>
					<NcButton variant="tertiary" :disabled="busy" @click="$emit('trash')">{{ t('cofre', 'Mover para a lixeira') }}</NcButton>
				</template>
				<template v-else>
					<NcButton variant="secondary" :disabled="busy" @click="$emit('restore')">{{ t('cofre', 'Restaurar') }}</NcButton>
					<NcButton variant="error" :disabled="busy" @click="$emit('delete')">{{ t('cofre', 'Excluir definitivamente') }}</NcButton>
				</template>
			</div>
			<NcNoteCard v-if="cipher.deletedDate !== null" type="info">{{ t('cofre', 'Este item está na lixeira.') }}</NcNoteCard>
			<NcNoteCard v-if="cipher.unavailable" type="warning">{{ cipher.unavailable }}</NcNoteCard>
			<template v-else>
				<template v-if="cipher.login">
					<CopyRow :label="t('cofre', 'Usuário')" :value="cipher.login.username" />
					<CopyRow :label="t('cofre', 'Senha')" :value="cipher.login.password" secret />
					<TotpRow v-if="cipher.login.totp" :secret="cipher.login.totp" />
					<CopyRow v-for="(u, i) in cipher.login.uris" :key="i" :label="t('cofre', 'Endereço')" :value="u" />
				</template>
				<template v-if="cipher.card">
					<CopyRow :label="t('cofre', 'Titular')" :value="cipher.card.cardholderName" />
					<CopyRow :label="t('cofre', 'Bandeira')" :value="cipher.card.brand" />
					<CopyRow :label="t('cofre', 'Número')" :value="cipher.card.number" secret />
					<CopyRow :label="t('cofre', 'Validade')" :value="[cipher.card.expMonth, cipher.card.expYear].filter(Boolean).join('/')" />
					<CopyRow :label="t('cofre', 'Código de segurança')" :value="cipher.card.code" secret />
				</template>
				<template v-if="cipher.identity">
					<CopyRow v-for="[k, v] in identityRows" :key="k" :label="identityLabels[k] ?? k" :value="v" />
				</template>
				<CopyRow v-for="(f, i) in cipher.fields" :key="'f' + i" :label="f.name" :value="f.value" :secret="f.hidden" />
				<CopyRow :label="t('cofre', 'Notas')" :value="cipher.notes" />
			</template>
		</template>
	</div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '@nextcloud/l10n'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import { useSession } from '../stores/session'
import { useVault } from '../stores/vault'
import CopyRow from './CopyRow.vue'
import TotpRow from './TotpRow.vue'
import type { DecryptedCipher } from '../crypto/cipher'

const props = defineProps<{ cipher: DecryptedCipher; busy?: boolean }>()
defineEmits<{ edit: []; favorite: []; trash: []; restore: []; delete: [] }>()
const identityLabels: Record<string, string> = {
	title: t('cofre', 'Tratamento'), firstName: t('cofre', 'Nome'), middleName: t('cofre', 'Nome do meio'), lastName: t('cofre', 'Sobrenome'),
	email: t('cofre', 'E-mail'), phone: t('cofre', 'Telefone'), company: t('cofre', 'Empresa'), username: t('cofre', 'Usuário'),
	address1: t('cofre', 'Endereço'), address2: t('cofre', 'Complemento'), city: t('cofre', 'Cidade'), state: t('cofre', 'Estado'),
	postalCode: t('cofre', 'CEP'), country: t('cofre', 'País'),
}
const session = useSession()
const password = ref('')
const verified = ref(false)
const checking = ref(false)
const incorrect = ref(false)

async function verify() {
	if (checking.value) return
	checking.value = true
	try {
		verified.value = await session.verifyPassword(password.value)
		incorrect.value = !verified.value
		if (verified.value) heading.value?.focus()
	} finally {
		password.value = ''
		checking.value = false
	}
}

const heading = ref<HTMLElement | null>(null)
defineExpose({ focus: () => heading.value?.focus() })
const vault = useVault()
/** Nomes das coleções da organização em que este item está. */
const collectionNames = computed(() => (props.cipher.collectionIds ?? [])
	.map((id) => vault.collections.find((c) => c.id === id)?.name)
	.filter((n): n is string => !!n)
	.join(', '))
const identityRows = computed(() => Object.entries(props.cipher.identity ?? {}).filter(([, v]) => v))
</script>

<style scoped>
.detail { max-width: 720px; }
.detail h2 { margin: 0 0 8px; font-size: 22px; overflow-wrap: anywhere; }
.detail h2:focus { outline: none; }
.detail__actions { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 8px; }
</style>
