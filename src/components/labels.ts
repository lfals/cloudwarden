// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from '@nextcloud/l10n'

export const IDENTITY_KEYS = ['title', 'firstName', 'middleName', 'lastName', 'email', 'phone', 'company', 'username', 'address1', 'address2', 'city', 'state', 'postalCode', 'country'] as const
export const CARD_KEYS = ['cardholderName', 'brand', 'number', 'expMonth', 'expYear', 'code'] as const

export function identityLabels(): Record<string, string> {
	return {
		title: t('cloudwarden', 'Tratamento'), firstName: t('cloudwarden', 'Nome'), middleName: t('cloudwarden', 'Nome do meio'), lastName: t('cloudwarden', 'Sobrenome'),
		email: t('cloudwarden', 'E-mail'), phone: t('cloudwarden', 'Telefone'), company: t('cloudwarden', 'Empresa'), username: t('cloudwarden', 'Usuário'),
		address1: t('cloudwarden', 'Endereço'), address2: t('cloudwarden', 'Complemento'), city: t('cloudwarden', 'Cidade'), state: t('cloudwarden', 'Estado'),
		postalCode: t('cloudwarden', 'CEP'), country: t('cloudwarden', 'País'),
	}
}

export function cardLabels(): Record<string, string> {
	return {
		cardholderName: t('cloudwarden', 'Titular'), brand: t('cloudwarden', 'Bandeira'), number: t('cloudwarden', 'Número'),
		expMonth: t('cloudwarden', 'Mês de validade'), expYear: t('cloudwarden', 'Ano de validade'), code: t('cloudwarden', 'Código de segurança'),
	}
}

export function typeName(type: number): string {
	return ({ 1: t('cloudwarden', 'Login'), 2: t('cloudwarden', 'Nota segura'), 3: t('cloudwarden', 'Cartão'), 4: t('cloudwarden', 'Identidade'), 5: t('cloudwarden', 'Chave SSH') } as Record<number, string>)[type] ?? ''
}
