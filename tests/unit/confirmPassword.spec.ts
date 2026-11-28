// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest'
import { PasswordConfirmationCancelled, confirmPassword } from '../../src/admin/confirmPassword'

describe('confirmPassword', () => {
	it('resolve direto quando a confirmação recente ainda vale', async () => {
		const require = vi.fn()
		await expect(confirmPassword({ PasswordConfirmation: { requiresPasswordConfirmation: () => false, requirePasswordConfirmation: require } })).resolves.toBeUndefined()
		expect(require).not.toHaveBeenCalled()
	})
	it('abre o diálogo e resolve quando o admin confirma', async () => {
		const pc = { requiresPasswordConfirmation: () => true, requirePasswordConfirmation: vi.fn((ok: () => void) => ok()) }
		await expect(confirmPassword({ PasswordConfirmation: pc })).resolves.toBeUndefined()
		expect(pc.requirePasswordConfirmation).toHaveBeenCalledOnce()
	})
	it('rejeita com PasswordConfirmationCancelled se o diálogo for fechado', async () => {
		const pc = { requiresPasswordConfirmation: () => true, requirePasswordConfirmation: (_ok: () => void, _o?: object, reject?: (r?: unknown) => void) => reject?.() }
		await expect(confirmPassword({ PasswordConfirmation: pc })).rejects.toBeInstanceOf(PasswordConfirmationCancelled)
	})
	it('sem a API do Nextcloud: erro claro (nunca segue sem confirmar)', async () => {
		await expect(confirmPassword({})).rejects.toThrow(/não está disponível/)
		await expect(confirmPassword(undefined)).rejects.toThrow(/não está disponível/)
	})
})
