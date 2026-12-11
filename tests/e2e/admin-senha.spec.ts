// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('confirmação de senha do admin: senha errada avisa e mantém o diálogo; a certa salva', async ({ page }) => {
	test.setTimeout(120_000) // o Nextcloud atrasa a resposta depois de senhas erradas seguidas
	await page.goto('/index.php/settings/admin/cloudwarden')
	const toggle = page.getByRole('switch', { name: /^Permitir desbloqueio rápido/ })
	await expect(toggle).toBeChecked()
	// O Nextcloud só pede a senha de novo depois de um tempo: aqui a confirmação anterior é tratada como vencida.
	const expire = () => page.evaluate(() => { (window as unknown as { nc_lastLogin: number }).nc_lastLogin = 0 })
	const label = page.getByText(/^Permitir desbloqueio rápido/)
	const dialog = page.getByRole('dialog', { name: 'Confirme sua senha' })
	const field = dialog.getByLabel('Senha do Nextcloud', { exact: true })

	// Cancelar não salva nem acusa erro. Aberto pelo teclado, o foco volta ao interruptor.
	await expire()
	await toggle.press('Space')
	await expect(field).toBeFocused()
	await page.keyboard.press('Escape')
	await expect(dialog).toBeHidden()
	await expect(toggle).toBeChecked()
	await expect(toggle).toBeFocused() // o teclado volta para onde estava
	await expect(page.getByText('Não foi possível salvar.', { exact: true })).toBeHidden()

	// Um 200 que não é do Nextcloud não vale como confirmação.
	await page.route('**/login/confirm', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' }))
	await label.click()
	await field.fill('admin')
	await field.press('Enter')
	await expect(dialog.getByText('Não foi possível confirmar a senha. Tente novamente.')).toBeVisible()
	await page.keyboard.press('Escape')
	await expect(dialog).toBeHidden()
	// Nem um 403 de proxy é senha errada.
	await page.route('**/login/confirm', (route) => route.fulfill({ status: 403, contentType: 'text/html', body: '<html></html>' }))
	await label.click()
	await field.fill('admin')
	await field.press('Enter')
	await expect(dialog.getByText('Não foi possível confirmar a senha. Tente novamente.')).toBeVisible()
	await page.keyboard.press('Escape')
	await expect(dialog).toBeHidden()
	await page.unroute('**/login/confirm')

	// Confirmando pelo teclado, o foco volta ao botão mesmo com o envio ainda em andamento.
	const saveMode = page.getByRole('button', { name: 'Salvar modo de autenticação', exact: true })
	let release!: () => void
	const held = new Promise<void>((resolve) => { release = resolve })
	await page.route('**/apps/cloudwarden/settings/authentication-mode', async (route) => { await held; await route.continue() })
	await saveMode.press('Enter')
	await field.fill('admin')
	await field.press('Enter')
	await expect(dialog).toBeHidden()
	await expect(saveMode).toBeFocused()
	const modeSaved = page.waitForResponse((r) => r.url().endsWith('/apps/cloudwarden/settings/authentication-mode'))
	release()
	await modeSaved
	await page.unroute('**/apps/cloudwarden/settings/authentication-mode')
	await expire()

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
