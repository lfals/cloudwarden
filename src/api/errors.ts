// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from '@nextcloud/l10n'

/**
 * O servidor exige segundo fator. `providers` são os ids oferecidos (0 = app autenticador/TOTP, 1 = e-mail).
 * `emailHint` é o e-mail mascarado ("e2*******@exemplo.com") e `emailSent` diz se o código por e-mail já foi enviado.
 */
export class TwoFactorRequiredError extends Error {
	constructor(public readonly providers: number[], public readonly emailHint: string = '', public readonly emailSent: boolean = false) { super('Second factor required') }
}

/** O código de segundo fator informado foi recusado. */
export class TwoFactorInvalidError extends Error {
	constructor() { super('Invalid verification code') }
}

/** O login foi cancelado (bloqueio ou abandono do formulário) enquanto estava em andamento. */
export class LoginCancelledError extends Error {
	constructor() { super('Login cancelado') }
}

/** SSO_ONLY: o servidor recusa o login por senha antes de conferi-la. A mensagem é traduzida para a UI. */
export class SsoRequiredError extends Error {
	constructor() { super(t('cloudwarden', 'This server only accepts single sign-on. Reload the page; if the button does not appear, contact your administrator.')) }
}

/** O item foi alterado em outro cliente depois da última sincronização (o servidor recusou a edição). */
export class StaleItemError extends Error {
	constructor() { super('O item foi alterado em outro lugar') }
}

/** O cofre está (ou ficou) bloqueado: a operação não pode continuar. A mensagem é traduzida para a UI. */
export class VaultLockedError extends Error {
	constructor() { super(t('cloudwarden', 'Vault is locked')) }
}

/** O material do desbloqueio rápido não serve mais (refresh token recusado). A mensagem é traduzida para a UI. */
export class QuickUnlockExpiredError extends Error {
	constructor() { super(t('cloudwarden', 'Quick unlock expired. Enter your master password and enable it again.')) }
}
