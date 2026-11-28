// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

/** O servidor exige segundo fator. `providers` são os ids oferecidos (0 = app autenticador/TOTP). */
export class TwoFactorRequiredError extends Error {
	constructor(public readonly providers: number[]) { super('Segundo fator necessário') }
}

/** O código de segundo fator informado foi recusado. */
export class TwoFactorInvalidError extends Error {
	constructor() { super('Código de verificação inválido') }
}

/** O login foi cancelado (bloqueio ou abandono do formulário) enquanto estava em andamento. */
export class LoginCancelledError extends Error {
	constructor() { super('Login cancelado') }
}

/** O item foi alterado em outro cliente depois da última sincronização (o servidor recusou a edição). */
export class StaleItemError extends Error {
	constructor() { super('O item foi alterado em outro lugar') }
}
