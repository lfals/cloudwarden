<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<NcDialog :open="open" :name="title" :message="message" :buttons="buttons" size="small" @update:open="$emit('update:open', $event)" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@nextcloud/l10n'
import NcDialog from '@nextcloud/vue/components/NcDialog'

const props = defineProps<{ open: boolean; title: string; message: string; confirmLabel: string }>()
const emit = defineEmits<{ 'update:open': [v: boolean]; confirm: [] }>()

const buttons = computed(() => [
	{ label: t('cloudwarden', 'Cancelar'), variant: 'tertiary' as const, callback: () => { emit('update:open', false) } },
	{ label: props.confirmLabel, variant: 'error' as const, callback: () => { emit('update:open', false); emit('confirm') } },
])
</script>
