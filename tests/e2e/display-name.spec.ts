// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, fillCredentials, openApp } from './helpers'

const settings = '/index.php/settings/admin/cloudwarden'
const app = '/index.php/apps/cloudwarden/'
const original = 'Cloudwarden'
const custom = 'Cofre de Senhas & equipe'

async function saveName(page: Page, name: string) {
	await page.goto(settings)
	await page.getByLabel('Nome de exibição do aplicativo', { exact: true }).fill(name)
	const reloaded = page.waitForEvent('load')
	const saved = page.waitForResponse(r => r.url().endsWith('/apps/cloudwarden/settings/display-name') && r.request().method() === 'POST')
	await page.getByRole('button', { name: 'Salvar nome de exibição', exact: true }).click()
	expect((await saved).status()).toBe(200)
	await reloaded
	await expect(page.getByLabel('Nome de exibição do aplicativo', { exact: true })).toHaveValue(name)
}

async function checkNavigation(page: Page, name: string) {
	const entry = await page.locator('#initial-state-core-apps').getAttribute('value')
	expect(entry).toBeTruthy()
	const entries = JSON.parse(Buffer.from(entry!, 'base64').toString()) as { id: string; name: string }[]
	expect(entries.filter(e => e.id === 'cloudwarden')).toEqual([expect.objectContaining({ name })])
}

test('admin renames the app, the label follows across pages, and blank restores the original', async ({ page }) => {
	test.setTimeout(120_000)
	try {
		await saveName(page, custom)
		await page.goto(app)
		await expect(page.getByRole('heading', { level: 1, name: custom, exact: true })).toBeVisible()
		await expect(page).toHaveTitle(new RegExp(custom))
		await checkNavigation(page, custom)
		await openApp(page)
		await fillCredentials(page, ACCOUNTS.pbkdf2.email)
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 60_000 })
		await expect(page.getByRole('heading', { level: 1, name: custom, exact: true })).toBeAttached()
	} finally {
		await saveName(page, '')
	}
	await page.goto(app)
	await expect(page.getByRole('heading', { level: 1, name: original, exact: true })).toBeVisible()
	await checkNavigation(page, original)
})

test('only a rejected name blames the input; other failures show a generic error', async ({ page }) => {
	await page.goto(settings)
	const field = page.getByLabel('Nome de exibição do aplicativo', { exact: true })
	const button = page.getByRole('button', { name: 'Salvar nome de exibição', exact: true })
	const rejected = page.getByText('Não foi possível salvar o nome.')

	await field.fill('<b>')
	await button.click()
	await expect(rejected).toBeVisible()

	await page.route('**/apps/cloudwarden/settings/display-name', route => route.fulfill({ status: 500, body: '' }))
	await field.fill(custom)
	await button.click()
	await expect(page.getByText('Não foi possível salvar.', { exact: true })).toBeVisible()
	await expect(rejected).toBeHidden()
})
