// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Modo SSO: o login convencional continua na tela e o SSO é uma alternativa abaixo dele. Aqui trocamos só o initial
// state da página; o provedor de identidade e a troca do código não fazem parte do ambiente de teste.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, fillCredentials } from './helpers'

const APP = '/index.php/apps/cloudwarden/'
const VAULT = 'https://vault.example.test'
const SSO_EMAIL = 'admin@exemplo.com'

async function openInSsoMode(page: Page, hash = ''): Promise<void> {
	await page.route(`**${APP}`, async (route) => {
		const response = await route.fetch()
		const value = Buffer.from(JSON.stringify({ email: SSO_EMAIL, mode: 'sso', vaultUrl: VAULT })).toString('base64')
		const pattern = /(id="initial-state-cloudwarden-login"[^>]*value=")[^"]*"/
		const original = await response.text()
		expect(original, 'initial state "login" não encontrado na página').toMatch(pattern)
		await route.fulfill({ response, body: original.replace(pattern, `$1${value}"`) })
	})
	await page.goto(APP + hash)
}

const ssoButton = (page: Page) => page.getByRole('button', { name: 'Usar autenticação única' })

test.describe('login com SSO ativado', () => {
	test('mostra o login convencional e o SSO, sem link para o cofre web', async ({ page }) => {
		await openInSsoMode(page)
		await expect(page.getByLabel('E-mail', { exact: true })).toBeEditable()
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(page.getByRole('button', { name: 'Desbloquear', exact: true })).toBeVisible()
		await expect(ssoButton(page)).toBeVisible()
		await expect(page.getByRole('link', { name: /cofre web/i })).toHaveCount(0)
		const axe = await new AxeBuilder({ page }).include('.cloudwarden').analyze()
		expect(axe.violations).toEqual([])
	})

	test('e-mail e senha mestra desbloqueiam um cofre com outro e-mail', async ({ page }) => {
		await openInSsoMode(page)
		await fillCredentials(page, ACCOUNTS.pbkdf2.email)
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 60_000 })
	})

	test('o botão de SSO leva ao Vaultwarden com PKCE', async ({ page }) => {
		await page.route(`${VAULT}/**`, (route) => route.fulfill({ contentType: 'text/html', body: 'provedor' }))
		await openInSsoMode(page)
		await ssoButton(page).click()
		await page.waitForURL(`${VAULT}/identity/connect/authorize?**`)
		const url = new URL(page.url())
		expect(url.searchParams.get('code_challenge_method')).toBe('S256')
		expect(url.searchParams.get('state')).toMatch(/^cw1-/)
	})

	test('retorno sem transação mostra o erro e mantém as duas opções', async ({ page }) => {
		await openInSsoMode(page, '#cloudwarden-sso?code=x&state=y')
		await expect(page.getByText('A sessão SSO expirou. Inicie novamente.')).toBeVisible()
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(ssoButton(page)).toBeVisible()
	})

	test('durante o retorno do SSO o formulário convencional some, e Voltar o traz de volta', async ({ page }) => {
		const state = 'cw1-' + 'a'.repeat(43)
		await page.addInitScript(({ state, email, vaultUrl }) => {
			if (!location.hash.startsWith('#cloudwarden-sso?')) return
			sessionStorage.setItem('cloudwarden.sso.pending', JSON.stringify({ state, email, vaultUrl, verifier: 'b'.repeat(43), expires: Date.now() + 60_000 }))
		}, { state, email: SSO_EMAIL, vaultUrl: VAULT })
		await page.route('**/proxy/identity/connect/token', (route) => route.fulfill({ json: { access_token: 'a.b.c', UserDecryptionOptions: { HasMasterPassword: true } } }))
		await page.route('**/proxy/api/accounts/profile', (route) => route.fulfill({ json: { email: SSO_EMAIL, emailVerified: true } }))
		const query = new URLSearchParams({ state, code: 'codigo', iss: VAULT, scope: 'api offline_access' })
		await openInSsoMode(page, `#cloudwarden-sso?${query}`)
		// O formulário convencional continua montado, mas oculto: só o e-mail (fixo) do SSO aparece.
		const emails = page.getByLabel('E-mail', { exact: true }).filter({ visible: true })
		await expect(emails).toHaveCount(1)
		await expect(emails).toHaveValue(SSO_EMAIL)
		await expect(emails).not.toBeEditable()
		await expect(page.getByRole('button', { name: 'Desbloquear', exact: true })).toHaveCount(1)
		await expect(ssoButton(page)).toHaveCount(0)
		await page.getByRole('button', { name: 'Voltar' }).click()
		await expect(emails).toBeEditable()
		await expect(ssoButton(page)).toBeVisible()
	})
})
