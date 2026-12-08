// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Gerador de senha, frase e usuário/e-mail: dentro do formulário de item. Pré-requisito: scripts/e2e-setup.sh.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, unlock } from './helpers'

const axe = (page: Page) => new AxeBuilder({ page })
	.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
	.disableRules(['region'])
	.exclude('#unified-search-trigger')

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())

async function newLogin(page: Page) {
	await page.getByRole('button', { name: /^Novo$/ }).click()
	await page.getByRole('menuitem', { name: 'Login' }).click()
}

test.describe('gerador no formulário de item', () => {
	test('usuário/e-mail: formatos, validação, copiar e usar no campo', async ({ page }) => {
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await newLogin(page)
		await page.getByRole('button', { name: 'Gerar nome de usuário' }).click()
		const gen = page.getByRole('region', { name: 'Gerador' })
		const output = gen.locator('output')
		const [local, domain] = ACCOUNTS.pbkdf2.email.split('@')

		// Subendereço, sugerido a partir do e-mail do login.
		await expect(gen.getByLabel('E-mail-base')).toHaveValue(ACCOUNTS.pbkdf2.email)
		await expect(output).toHaveText(new RegExp(`^${local}\\+[a-z0-9]{8}@${domain}$`))
		await gen.getByLabel('E-mail-base').fill('a b@exemplo.com')
		await expect(gen.getByText('Informe um e-mail-base válido, como nome@exemplo.com')).toBeVisible()
		await expect(output).toHaveCount(0)
		await expect(gen.getByRole('button', { name: 'Usar como usuário' })).toBeDisabled()
		await expect(gen.getByRole('button', { name: 'Copiar', exact: true })).toBeDisabled()

		// Catch-all.
		await gen.getByLabel('Formato').selectOption('catchall')
		await expect(gen.getByText('Informe o seu domínio para gerar.')).toBeVisible()
		await gen.getByLabel('Domínio').fill('meu dominio.com')
		await expect(gen.getByText('Informe um domínio válido, como exemplo.com')).toBeVisible()
		await gen.getByLabel('Domínio').fill('meudominio.com')
		await expect(output).toHaveText(/^[a-z0-9]{8}@meudominio\.com$/)
		expect((await axe(page).analyze()).violations, 'formulário com o gerador de e-mail').toEqual([])

		// Enter num campo do gerador não salva o item.
		await gen.getByLabel('Domínio').press('Enter')
		await expect(page.getByRole('heading', { name: 'Novo item: login' })).toBeVisible()
		await expect(page.getByText('Informe um nome.')).toHaveCount(0)

		// Usuário aleatório.
		await gen.getByLabel('Formato').selectOption('words')
		await gen.getByLabel('Separador').fill('.')
		await expect(output).toHaveText(/^[a-z-]+\.[a-z-]+\d{2}$/)

		// Alternar de modo não perde as opções dos outros.
		await gen.getByRole('button', { name: 'Senha', exact: true }).click()
		await gen.getByLabel('Tamanho').fill('32')
		await gen.getByRole('button', { name: 'Usuário/E-mail' }).click()
		await expect(gen.getByLabel('Separador')).toHaveValue('.')
		await gen.getByLabel('Formato').selectOption('catchall')
		await expect(gen.getByLabel('Domínio')).toHaveValue('meudominio.com')
		await gen.getByRole('button', { name: 'Senha', exact: true }).click()
		await expect(gen.getByLabel('Tamanho')).toHaveValue('32')

		await gen.getByRole('button', { name: 'Usuário/E-mail' }).click()
		const value = await output.innerText()
		await gen.getByRole('button', { name: 'Copiar', exact: true }).click()
		await expect(gen.getByRole('button', { name: 'Copiado' })).toBeVisible()
		expect(await clipboard(page)).toBe(value)
		await gen.getByRole('button', { name: 'Usar como usuário' }).click()
		await expect(page.getByRole('textbox', { name: 'Usuário', exact: true })).toHaveValue(value)
		await expect(gen).toHaveCount(0)
	})
})
