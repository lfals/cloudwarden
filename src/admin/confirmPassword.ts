// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from '@nextcloud/l10n'

/** API do núcleo do Nextcloud para pedir a senha do usuário de novo (ações sensíveis). */
interface OcPasswordConfirmation {
	requiresPasswordConfirmation(): boolean
	requirePasswordConfirmation(callback: () => void, options?: object, rejectCallback?: (reason?: unknown) => void): void
}

export class PasswordConfirmationCancelled extends Error {
	constructor() { super('Confirmação de senha cancelada') }
}

/**
 * Resolve quando o usuário confirma a senha (ou quando a confirmação recente ainda vale);
 * rejeita com PasswordConfirmationCancelled se ele fechar o diálogo.
 * Não usa o pacote @nextcloud/password-confirmation (v1, UMD): o empacotamento dele entrega um `default` não chamável.
 */
type OcLike = { PasswordConfirmation?: OcPasswordConfirmation }
const globalOc = (): OcLike | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as { OC?: OcLike }).OC)

export function confirmPassword(oc: OcLike | undefined = globalOc()): Promise<void> {
	const pc = oc?.PasswordConfirmation
	if (!pc) return Promise.reject(new Error(t('cloudwarden', 'A confirmação de senha do Nextcloud não está disponível.')))
	if (!pc.requiresPasswordConfirmation()) return Promise.resolve()
	return new Promise((resolve, reject) => {
		pc.requirePasswordConfirmation(() => resolve(), {}, () => reject(new PasswordConfirmationCancelled()))
	})
}
