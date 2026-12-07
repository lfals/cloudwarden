// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from '@nextcloud/l10n'

export const IDENTITY_KEYS = ['title', 'firstName', 'middleName', 'lastName', 'email', 'phone', 'company', 'username', 'address1', 'address2', 'city', 'state', 'postalCode', 'country'] as const
export const CARD_KEYS = ['cardholderName', 'brand', 'number', 'expMonth', 'expYear', 'code'] as const

export function identityLabels(): Record<string, string> {
	return {
		title: t('cloudwarden', 'Title'), firstName: t('cloudwarden', 'Name'), middleName: t('cloudwarden', 'Middle name'), lastName: t('cloudwarden', 'Last name'),
		email: t('cloudwarden', 'Email'), phone: t('cloudwarden', 'Phone'), company: t('cloudwarden', 'Company'), username: t('cloudwarden', 'Username'),
		address1: t('cloudwarden', 'Address'), address2: t('cloudwarden', 'Address line 2'), city: t('cloudwarden', 'City'), state: t('cloudwarden', 'State'),
		postalCode: t('cloudwarden', 'Postal code'), country: t('cloudwarden', 'Country'),
	}
}

export function cardLabels(): Record<string, string> {
	return {
		cardholderName: t('cloudwarden', 'Cardholder'), brand: t('cloudwarden', 'Brand'), number: t('cloudwarden', 'Number'),
		expMonth: t('cloudwarden', 'Expiration month'), expYear: t('cloudwarden', 'Expiration year'), code: t('cloudwarden', 'Security code'),
	}
}

export function typeName(type: number): string {
	return ({ 1: t('cloudwarden', 'Login'), 2: t('cloudwarden', 'Secure note'), 3: t('cloudwarden', 'Card'), 4: t('cloudwarden', 'Identity'), 5: t('cloudwarden', 'SSH key') } as Record<number, string>)[type] ?? ''
}
