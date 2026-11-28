<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcDialog :open="open" :name="title" :buttons="buttons" is-form size="small" @update:open="$emit('update:open', $event)" @submit="save">
		<!-- O NcModal ignora o Esc quando o foco está num campo de texto; sem isto o teclado não fecha o diálogo. -->
		<NcTextField v-model="value" :label="t('cloudwarden', 'Nome da pasta')" required autocomplete="off" @keydown.esc.stop="emit('update:open', false)" :error="touched && !value.trim()" :helper-text="touched && !value.trim() ? t('cloudwarden', 'Informe um nome.') : ''" />
	</NcDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@nextcloud/l10n'
import NcDialog from '@nextcloud/vue/components/NcDialog'
import NcTextField from '@nextcloud/vue/components/NcTextField'

const props = defineProps<{ open: boolean; title: string; initial?: string }>()
const emit = defineEmits<{ 'update:open': [v: boolean]; save: [name: string] }>()

const value = ref('')
const touched = ref(false)
watch(() => props.open, (o) => { if (o) { value.value = props.initial ?? ''; touched.value = false } })

function save() {
	touched.value = true
	if (!value.value.trim()) return
	emit('update:open', false)
	emit('save', value.value.trim())
}

const buttons = computed(() => [
	{ label: t('cloudwarden', 'Cancelar'), variant: 'tertiary' as const, callback: () => { emit('update:open', false) } },
	{ label: t('cloudwarden', 'Salvar'), type: 'submit' as const, variant: 'primary' as const, callback: () => false },
])
</script>
