// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from '@nextcloud/l10n'

/** Do núcleo do Nextcloud só interessa saber se a senha precisa ser pedida de novo. */
interface OcPasswordConfirmation {
	requiresPasswordConfirmation(): boolean
}

export class PasswordConfirmationCancelled extends Error {
	constructor() { super('Password confirmation cancelled') }
}

type OcLike = { PasswordConfirmation?: OcPasswordConfirmation }
const globalOc = (): OcLike | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as { OC?: OcLike }).OC)

/**
 * Resolve quando a confirmação recente ainda vale ou quando `ask` (o diálogo de senha) devolve true;
 * rejeita com PasswordConfirmationCancelled se o diálogo for fechado.
 * Não usa o pacote @nextcloud/password-confirmation (v1, UMD): o empacotamento dele entrega um `default` não chamável.
 */
export async function confirmPassword(ask: () => Promise<boolean>, oc: OcLike | undefined = globalOc()): Promise<void> {
	const pc = oc?.PasswordConfirmation
	if (!pc) throw new Error(t('cloudwarden', 'Nextcloud password confirmation is not available.'))
	if (!pc.requiresPasswordConfirmation()) return
	if (!(await ask())) throw new PasswordConfirmationCancelled()
}
