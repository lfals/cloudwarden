// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from '@nextcloud/l10n'

export const IDENTITY_KEYS = ['title', 'firstName', 'middleName', 'lastName', 'email', 'phone', 'company', 'username', 'address1', 'address2', 'city', 'state', 'postalCode', 'country'] as const
export const CARD_KEYS = ['cardholderName', 'brand', 'number', 'expMonth', 'expYear', 'code'] as const

export function identityLabels(): Record<string, string> {
	return {
		title: t('cofre', 'Tratamento'), firstName: t('cofre', 'Nome'), middleName: t('cofre', 'Nome do meio'), lastName: t('cofre', 'Sobrenome'),
		email: t('cofre', 'E-mail'), phone: t('cofre', 'Telefone'), company: t('cofre', 'Empresa'), username: t('cofre', 'Usuário'),
		address1: t('cofre', 'Endereço'), address2: t('cofre', 'Complemento'), city: t('cofre', 'Cidade'), state: t('cofre', 'Estado'),
		postalCode: t('cofre', 'CEP'), country: t('cofre', 'País'),
	}
}

export function cardLabels(): Record<string, string> {
	return {
		cardholderName: t('cofre', 'Titular'), brand: t('cofre', 'Bandeira'), number: t('cofre', 'Número'),
		expMonth: t('cofre', 'Mês de validade'), expYear: t('cofre', 'Ano de validade'), code: t('cofre', 'Código de segurança'),
	}
}

export function typeName(type: number): string {
	return ({ 1: t('cofre', 'Login'), 2: t('cofre', 'Nota segura'), 3: t('cofre', 'Cartão'), 4: t('cofre', 'Identidade') } as Record<number, string>)[type] ?? ''
}
