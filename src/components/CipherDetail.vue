<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div class="detail">
		<h2 ref="heading" tabindex="-1">{{ cipher.name }}</h2>
		<form v-if="cipher.reprompt && !verified && !cipher.unavailable" @submit.prevent="verify">
			<NcPasswordField v-model="password" :label="t('cloudwarden', 'Confirme a senha mestra para abrir este item')" autocomplete="current-password" required :disabled="checking" />
			<NcButton type="submit" :disabled="checking || !password">{{ t('cloudwarden', 'Confirmar') }}</NcButton>
			<NcNoteCard v-if="incorrect" type="error" show-alert>{{ t('cloudwarden', 'Não foi possível confirmar a senha mestra.') }}</NcNoteCard>
		</form>
		<template v-else>
			<NcNoteCard v-if="cipher.readOnly && cipher.readOnlyReason === 'organization'" type="info">
				{{ t('cloudwarden', 'Item da organização “{nome}”. Somente leitura nesta versão.', { nome: cipher.organizationName ?? '' }) }}
				<template v-if="collectionNames">{{ ' ' + t('cloudwarden', 'Coleções: {lista}.', { lista: collectionNames }) }}</template>
			</NcNoteCard>
			<NcNoteCard v-else-if="cipher.readOnly" type="info">{{ t('cloudwarden', 'Chaves SSH são somente leitura nesta versão.') }}</NcNoteCard>
			<div v-if="!cipher.unavailable && !cipher.readOnly" class="detail__actions" role="group" :aria-label="t('cloudwarden', 'Ações do item')">
				<template v-if="cipher.deletedDate === null">
					<NcButton v-if="!cipher.unavailable" variant="secondary" :disabled="busy" @click="$emit('edit')">{{ t('cloudwarden', 'Editar') }}</NcButton>
					<NcButton v-if="!cipher.unavailable" variant="tertiary" :aria-pressed="cipher.favorite" :disabled="busy" @click="$emit('favorite')">{{ cipher.favorite ? t('cloudwarden', '★ Favorito') : t('cloudwarden', '☆ Favoritar') }}</NcButton>
					<NcButton variant="tertiary" :disabled="busy" @click="$emit('trash')">{{ t('cloudwarden', 'Mover para a lixeira') }}</NcButton>
				</template>
				<template v-else>
					<NcButton variant="secondary" :disabled="busy" @click="$emit('restore')">{{ t('cloudwarden', 'Restaurar') }}</NcButton>
					<NcButton variant="error" :disabled="busy" @click="$emit('delete')">{{ t('cloudwarden', 'Excluir definitivamente') }}</NcButton>
				</template>
			</div>
			<NcNoteCard v-if="cipher.deletedDate !== null" type="info">{{ t('cloudwarden', 'Este item está na lixeira.') }}</NcNoteCard>
			<NcNoteCard v-if="cipher.unavailable" type="warning">{{ cipher.unavailable }}</NcNoteCard>
			<template v-else>
				<template v-if="cipher.login">
					<CopyRow :label="t('cloudwarden', 'Usuário')" :value="cipher.login.username" />
					<CopyRow :label="t('cloudwarden', 'Senha')" :value="cipher.login.password" secret />
					<TotpRow v-if="cipher.login.totp" :secret="cipher.login.totp" />
					<CopyRow v-for="(u, i) in cipher.login.uris" :key="i" :label="t('cloudwarden', 'Endereço')" :value="u" />
				</template>
				<template v-if="cipher.card">
					<CopyRow :label="t('cloudwarden', 'Titular')" :value="cipher.card.cardholderName" />
					<CopyRow :label="t('cloudwarden', 'Bandeira')" :value="cipher.card.brand" />
					<CopyRow :label="t('cloudwarden', 'Número')" :value="cipher.card.number" secret />
					<CopyRow :label="t('cloudwarden', 'Validade')" :value="[cipher.card.expMonth, cipher.card.expYear].filter(Boolean).join('/')" />
					<CopyRow :label="t('cloudwarden', 'Código de segurança')" :value="cipher.card.code" secret />
				</template>
				<template v-if="cipher.sshKey">
					<CopyRow :label="t('cloudwarden', 'Chave pública')" :value="cipher.sshKey.publicKey" />
					<CopyRow :label="t('cloudwarden', 'Impressão digital')" :value="cipher.sshKey.keyFingerprint" />
					<CopyRow :label="t('cloudwarden', 'Chave privada')" :value="cipher.sshKey.privateKey" secret />
				</template>
				<template v-if="cipher.identity">
					<CopyRow v-for="[k, v] in identityRows" :key="k" :label="identityLabels[k] ?? k" :value="v" />
				</template>
				<CopyRow v-for="(f, i) in cipher.fields" :key="'f' + i" :label="f.name" :value="f.value" :secret="f.hidden" />
				<section v-if="cipher.attachments?.length || canAttach" class="attachments" :aria-labelledby="'att-' + cipher.id">
					<h3 :id="'att-' + cipher.id">{{ t('cloudwarden', 'Anexos') }}</h3>
					<ul v-if="cipher.attachments?.length" class="attachments__list">
						<li v-for="a in cipher.attachments" :key="a.id" class="attachments__item">
							<span class="attachments__name">{{ a.name }}</span>
							<span class="attachments__size">{{ a.sizeName }}</span>
							<NcButton variant="secondary" :disabled="busy" :aria-label="t('cloudwarden', 'Baixar {nome}', { nome: a.name })" @click="$emit('download', a)">{{ t('cloudwarden', 'Baixar') }}</NcButton>
							<NcButton v-if="canAttach" variant="tertiary" :disabled="busy" :aria-label="t('cloudwarden', 'Remover anexo {nome}', { nome: a.name })" @click="$emit('removeAttachment', a)">{{ t('cloudwarden', 'Remover') }}</NcButton>
						</li>
					</ul>
					<template v-if="canAttach">
						<input ref="fileInput" type="file" hidden :aria-label="t('cloudwarden', 'Escolher arquivo para anexar')" @change="onFile">
						<NcButton variant="secondary" :disabled="busy" @click="fileInput?.click()">{{ t('cloudwarden', 'Adicionar anexo') }}</NcButton>
					</template>
				</section>
				<CopyRow :label="t('cloudwarden', 'Notas')" :value="cipher.notes" />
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
import type { DecryptedAttachment, DecryptedCipher } from '../crypto/cipher'

const props = defineProps<{ cipher: DecryptedCipher; busy?: boolean }>()
const emit = defineEmits<{ edit: []; favorite: []; trash: []; restore: []; delete: []; download: [a: DecryptedAttachment]; removeAttachment: [a: DecryptedAttachment]; addAttachment: [file: File] }>()
const identityLabels: Record<string, string> = {
	title: t('cloudwarden', 'Tratamento'), firstName: t('cloudwarden', 'Nome'), middleName: t('cloudwarden', 'Nome do meio'), lastName: t('cloudwarden', 'Sobrenome'),
	email: t('cloudwarden', 'E-mail'), phone: t('cloudwarden', 'Telefone'), company: t('cloudwarden', 'Empresa'), username: t('cloudwarden', 'Usuário'),
	address1: t('cloudwarden', 'Endereço'), address2: t('cloudwarden', 'Complemento'), city: t('cloudwarden', 'Cidade'), state: t('cloudwarden', 'Estado'),
	postalCode: t('cloudwarden', 'CEP'), country: t('cloudwarden', 'País'),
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
/** Anexar e remover só em itens pessoais ativos; itens de organização e da lixeira só têm download. */
const canAttach = computed(() => !props.cipher.readOnly && !props.cipher.unavailable && props.cipher.deletedDate === null)
const fileInput = ref<HTMLInputElement | null>(null)
function onFile(e: Event) {
	const input = e.target as HTMLInputElement
	const file = input.files?.[0]
	input.value = '' // permite escolher o mesmo arquivo de novo
	if (file) emit('addAttachment', file)
}
/** Nomes das coleções da organização em que este item está. */
const collectionNames = computed(() => (props.cipher.collectionIds ?? [])
	.map((id) => vault.collections.find((c) => c.id === id)?.name)
	.filter((n): n is string => !!n)
	.join(', '))
const identityRows = computed(() => Object.entries(props.cipher.identity ?? {}).filter(([, v]) => v))
</script>

<style scoped>
.detail { max-width: 720px; }
.attachments { padding: 8px 0; border-bottom: 1px solid var(--color-border); }
.attachments h3 { margin: 0 0 6px; font-size: 13px; font-weight: normal; color: var(--color-text-maxcontrast); }
.attachments__list { list-style: none; margin: 0 0 8px; padding: 0; }
.attachments__item { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 4px 0; }
.attachments__name { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
.attachments__size { color: var(--color-text-maxcontrast); font-size: 13px; }
.sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.detail h2 { margin: 0 0 8px; font-size: 22px; overflow-wrap: anywhere; }
.detail h2:focus { outline: none; }
.detail__actions { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 8px; }
</style>
