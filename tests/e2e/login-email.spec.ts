// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Issue 28: o e-mail do login vem do Nextcloud. O admin de teste tem e-mail (scripts/e2e-setup.sh); os outros casos
// de origem (UID em formato de e-mail, nenhum) são cobertos no PHPUnit, e aqui trocamos só o initial state da página.
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, fillCredentials, openApp, password } from './helpers'

const APP = '/index.php/apps/cloudwarden/'
const ADMIN_EMAIL = 'admin@exemplo.com'

/** Abre o app com outro valor de e-mail no initial state (o que o PageController entregaria para outro usuário). */
async function openWithEmail(page: Page, email: string): Promise<void> {
	await page.route(`**${APP}`, async (route) => {
		const response = await route.fetch()
		const value = Buffer.from(JSON.stringify({ email })).toString('base64')
		const pattern = /(id="initial-state-cloudwarden-login"[^>]*value=")[^"]*"/
		const original = await response.text()
		expect(original, 'initial state "login" não encontrado na página').toMatch(pattern)
		const html = original.replace(pattern, `$1${value}"`)
		await route.fulfill({ response, body: html })
	})
	await page.goto(APP)
	await expect(page.getByLabel('Senha mestra')).toBeVisible()
}

test.describe('e-mail do login pré-preenchido', () => {
	test('usuário com e-mail no Nextcloud: campo preenchido, foco na senha mestra e senha vazia', async ({ page }) => {
		await page.goto(APP)
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(ADMIN_EMAIL)
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(page.getByLabel('Senha mestra')).toHaveValue('')
	})

	test('sem e-mail: campo vazio e foco no e-mail', async ({ page }) => {
		await openWithEmail(page, '')
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue('')
		await expect(page.getByLabel('E-mail', { exact: true })).toBeFocused()
	})

	test('o campo continua editável: troca por outro e-mail do Vaultwarden e entra', async ({ page }) => {
		await openApp(page)
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(ADMIN_EMAIL)
		await fillCredentials(page, ACCOUNTS.pbkdf2.email) // fill() troca o valor pré-preenchido
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 60_000 })
	})

	test('o e-mail pré-preenchido é normalizado como o digitado (espaços e maiúsculas)', async ({ page }) => {
		await openWithEmail(page, `  ${ACCOUNTS.pbkdf2.email.toUpperCase()} `)
		await page.getByLabel('Senha mestra').fill(password())
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 60_000 })
	})
})
