<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
<!-- Gerador avulso. Quem usa monta com v-if: ao fechar (ou bloquear) o valor gerado é descartado junto. -->
<template>
	<NcDialog :open="true" :name="t('cloudwarden', 'Generator')" size="normal" @closing="$emit('close')" @update:open="$event || $emit('close')">
		<!-- O NcModal ignora o Esc quando o foco está num campo de texto; sem isto o teclado não fecha o diálogo. -->
		<div class="gendialog" @keydown.esc.stop="$emit('close')">
			<PasswordGenerator :use-label="t('cloudwarden', 'Create item with this value')" @use="(value, field) => $emit('create', value, field)" />
		</div>
	</NcDialog>
</template>

<script setup lang="ts">
import { t } from '@nextcloud/l10n'
import NcDialog from '@nextcloud/vue/components/NcDialog'
import PasswordGenerator from './PasswordGenerator.vue'

defineEmits<{ close: []; create: [value: string, field: 'username' | 'password'] }>()
</script>

<style scoped>
.gendialog { padding-block-end: 12px; }
</style>
