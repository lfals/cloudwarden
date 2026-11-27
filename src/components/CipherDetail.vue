<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<section class="detail" :aria-label="cipher.name">
		<h2>{{ cipher.name }}</h2>
		<NcNoteCard v-if="cipher.unavailable" type="warning">{{ cipher.unavailable }}</NcNoteCard>
		<template v-else>
			<template v-if="cipher.login">
				<CopyRow :label="t('cofre', 'Usuário')" :value="cipher.login.username" />
				<CopyRow :label="t('cofre', 'Senha')" :value="cipher.login.password" secret />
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
	</section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@nextcloud/l10n'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import CopyRow from './CopyRow.vue'
import type { DecryptedCipher } from '../crypto/cipher'

const props = defineProps<{ cipher: DecryptedCipher }>()
const identityLabels: Record<string, string> = {
	title: 'Tratamento', firstName: 'Nome', middleName: 'Nome do meio', lastName: 'Sobrenome', email: 'E-mail', phone: 'Telefone', company: 'Empresa',
	username: 'Usuário', address1: 'Endereço', address2: 'Complemento', city: 'Cidade', state: 'Estado', postalCode: 'CEP', country: 'País',
}
const identityRows = computed(() => Object.entries(props.cipher.identity ?? {}).filter(([, v]) => v))
</script>

<style scoped>
.detail h2 { margin: 0 0 8px; font-size: 22px; overflow-wrap: anywhere; }
</style>
