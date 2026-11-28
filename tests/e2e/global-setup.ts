// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Entra uma vez no Nextcloud como admin e guarda a sessão; os testes reaproveitam o storageState.
import { chromium, type FullConfig } from '@playwright/test'

export default async function globalSetup(config: FullConfig): Promise<void> {
	const { baseURL, channel } = config.projects[0].use
	const browser = await chromium.launch({ channel })
	const page = await browser.newPage({ baseURL, locale: 'pt-BR' })
	await page.goto('/index.php/login')
	await page.locator('input[name=user]').fill('admin')
	await page.locator('input[name=password]').fill('admin')
	await page.locator('button[type=submit]').click()
	await page.waitForURL((u) => !u.pathname.includes('/login'))
	await page.context().storageState({ path: new URL('./.auth.json', import.meta.url).pathname })
	await browser.close()
}
