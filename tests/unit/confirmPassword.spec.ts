// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest'
import { PasswordConfirmationCancelled, confirmPassword } from '../../src/admin/confirmPassword'

const oc = (required: boolean) => ({ PasswordConfirmation: { requiresPasswordConfirmation: () => required } })

describe('confirmPassword', () => {
	it('resolve direto quando a confirmação recente ainda vale', async () => {
		const ask = vi.fn()
		await expect(confirmPassword(ask, oc(false))).resolves.toBeUndefined()
		expect(ask).not.toHaveBeenCalled()
	})
	it('abre o diálogo e resolve quando o admin confirma', async () => {
		const ask = vi.fn(async () => true)
		await expect(confirmPassword(ask, oc(true))).resolves.toBeUndefined()
		expect(ask).toHaveBeenCalledOnce()
	})
	it('rejeita com PasswordConfirmationCancelled se o diálogo for fechado', async () => {
		await expect(confirmPassword(async () => false, oc(true))).rejects.toBeInstanceOf(PasswordConfirmationCancelled)
	})
	it('sem a API do Nextcloud: erro claro (nunca segue sem confirmar)', async () => {
		const ask = vi.fn(async () => true)
		await expect(confirmPassword(ask, {})).rejects.toThrow(/not available/)
		await expect(confirmPassword(ask, undefined)).rejects.toThrow(/not available/)
		expect(ask).not.toHaveBeenCalled()
	})
})
