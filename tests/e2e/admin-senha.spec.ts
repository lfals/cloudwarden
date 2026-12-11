// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('confirmação de senha do admin: senha errada avisa e mantém o diálogo; a certa salva', async ({ page }) => {
	await page.goto('/index.php/settings/admin/cloudwarden')
	const toggle = page.getByRole('switch', { name: /^Permitir desbloqueio rápido/ })
	await expect(toggle).toBeChecked()
	// O Nextcloud só pede a senha de novo depois de um tempo: aqui a confirmação anterior é tratada como vencida.
	const expire = () => page.evaluate(() => { (window as unknown as { nc_lastLogin: number }).nc_lastLogin = 0 })
	const label = page.getByText(/^Permitir desbloqueio rápido/)
	const dialog = page.getByRole('dialog', { name: 'Confirme sua senha' })
	const field = dialog.getByLabel('Senha do Nextcloud', { exact: true })

	// Cancelar não salva nem acusa erro.
	await expire()
	await label.click()
	await expect(field).toBeFocused()
	await page.keyboard.press('Escape')
	await expect(dialog).toBeHidden()
	await expect(toggle).toBeChecked()
	await expect(page.getByText('Não foi possível salvar.', { exact: true })).toBeHidden()

	await label.click()
	await field.fill('senha-errada')
	await field.press('Enter')
	await expect(dialog.getByText('Senha incorreta.')).toBeVisible({ timeout: 30_000 })
	await expect(field).toBeFocused()
	expect((await new AxeBuilder({ page }).include('.password-dialog').analyze()).violations).toEqual([])

	try {
		const saved = page.waitForResponse((r) => r.url().endsWith('/apps/cloudwarden/settings/quick-unlock'))
		await field.fill('admin')
		await field.press('Enter')
		expect((await saved).status()).toBe(200)
		await expect(dialog).toBeHidden()
		await expect(toggle).not.toBeChecked()
	} finally {
		await page.reload()
		if (!await toggle.isChecked()) {
			const restored = page.waitForResponse((r) => r.url().endsWith('/apps/cloudwarden/settings/quick-unlock'))
			await label.click()
			expect((await restored).status()).toBe(200)
		}
	}
})
