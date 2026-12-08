// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Modo SSO: o login convencional continua na tela e o SSO é uma alternativa abaixo dele. Aqui trocamos só o initial
// state da página; o provedor de identidade e a troca do código não fazem parte do ambiente de teste.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, fillCredentials, password } from './helpers'

const APP = '/index.php/apps/cloudwarden/'
const VAULT = 'https://vault.example.test'
const SSO_EMAIL = 'admin@exemplo.com'

async function openInSsoMode(page: Page, hash = '', email = SSO_EMAIL, extra: Record<string, unknown> = {}): Promise<void> {
	await page.route(`**${APP}`, async (route) => {
		const response = await route.fetch()
		const value = Buffer.from(JSON.stringify({ email, mode: 'sso', vaultUrl: VAULT, ...extra })).toString('base64')
		const pattern = /(id="initial-state-cloudwarden-login"[^>]*value=")[^"]*"/
		const original = await response.text()
		expect(original, 'initial state "login" não encontrado na página').toMatch(pattern)
		await route.fulfill({ response, body: original.replace(pattern, `$1${value}"`) })
	})
	await page.goto(APP + hash)
}

/** Simula a volta do provedor: transação pendente no sessionStorage e código no fragmento. */
async function returnFromSso(page: Page, email: string, token: Record<string, unknown>, options: { institutional?: string; returned?: string; extra?: Record<string, unknown> } = {}): Promise<void> {
	const state = 'cw1-' + 'a'.repeat(43)
	await page.addInitScript(({ state, email, institutional, vaultUrl }) => {
		if (!location.hash.startsWith('#cloudwarden-sso?')) return
		sessionStorage.setItem('cloudwarden.sso.pending', JSON.stringify({ state, email: institutional, expected: email, vaultUrl, verifier: 'b'.repeat(43), expires: Date.now() + 60_000 }))
	}, { state, email, institutional: options.institutional ?? email, vaultUrl: VAULT })
	await page.route('**/proxy/identity/connect/token', (route) => route.fulfill({ json: token }))
	await page.route('**/proxy/api/accounts/profile', (route) => route.fulfill({ json: { email: options.returned ?? email, emailVerified: true } }))
	const query = new URLSearchParams({ state, code: 'codigo', iss: VAULT, scope: 'api offline_access' })
	await page.goto('about:blank')
	await openInSsoMode(page, `#cloudwarden-sso?${query}`, options.institutional ?? email, options.extra)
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

	test('com SSO_ONLY aparece só o SSO, com o e-mail do Nextcloud preenchido e editável', async ({ page }) => {
		await openInSsoMode(page, '', SSO_EMAIL, { ssoOnly: true })
		await expect(ssoButton(page)).toBeFocused()
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(SSO_EMAIL)
		await expect(page.getByLabel('E-mail', { exact: true })).toBeEditable()
		await expect(page.getByLabel('Senha mestra')).toHaveCount(0)
		await expect(page.getByRole('button', { name: 'Desbloquear', exact: true })).toHaveCount(0)
		await expect(page.getByText('ou', { exact: true })).toHaveCount(0)
		const axe = await new AxeBuilder({ page }).include('.cloudwarden').analyze()
		expect(axe.violations).toEqual([])
	})

	test('com SSO_ONLY o e-mail editado vale para a conta que volta do provedor', async ({ page }) => {
		await page.route(`${VAULT}/**`, (route) => route.fulfill({ contentType: 'text/html', body: 'provedor' }))
		await openInSsoMode(page, '', SSO_EMAIL, { ssoOnly: true })
		await page.getByLabel('E-mail', { exact: true }).fill(' Outro@Exemplo.com ')
		await ssoButton(page).click()
		await page.waitForURL(`${VAULT}/identity/connect/authorize?**`)

		// A transação é a que o app gravou: a volta não a reescreve.
		const state = new URL(page.url()).searchParams.get('state')!
		await page.route('**/proxy/identity/connect/token', (route) => route.fulfill({ json: { access_token: 'a.b.c', UserDecryptionOptions: { HasMasterPassword: true } } }))
		await page.route('**/proxy/api/accounts/profile', (route) => route.fulfill({ json: { email: 'outro@exemplo.com', emailVerified: true } }))
		await page.goto(APP + '#cloudwarden-sso?' + new URLSearchParams({ state, code: 'codigo', iss: VAULT, scope: 'api offline_access' }))
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue('outro@exemplo.com')
		await expect(page.getByLabel('E-mail', { exact: true })).not.toBeEditable()
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
	})

	test('com SSO_ONLY a conta diferente da digitada é recusada, e cofre novo só no e-mail institucional', async ({ page }) => {
		const token = { access_token: 'a.b.c', UserDecryptionOptions: { HasMasterPassword: true } }
		const edited = { institutional: SSO_EMAIL, extra: { ssoOnly: true } }
		await returnFromSso(page, 'outro@exemplo.com', token, { ...edited, returned: SSO_EMAIL })
		await expect(page.getByText('A conta autenticada não corresponde ao e-mail informado.')).toBeVisible()
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue('outro@exemplo.com')

		await returnFromSso(page, 'outro@exemplo.com', { access_token: 'a.b.c', UserDecryptionOptions: { HasMasterPassword: false } }, edited)
		await expect(page.getByText('Um cofre novo só pode ser criado para o seu e-mail institucional.')).toBeVisible()
		await expect(page.getByLabel('Senha mestra')).toHaveCount(0)
	})

	test('sem o campo na tela, o e-mail digitado antes não fica valendo escondido', async ({ page }) => {
		// Tentativa feita no SSO_ONLY com outro e-mail; o servidor voltou a aceitar senha antes da volta.
		const token = { access_token: 'a.b.c', UserDecryptionOptions: { HasMasterPassword: true } }
		await returnFromSso(page, 'outro@exemplo.com', token, { institutional: SSO_EMAIL })
		await page.getByRole('button', { name: 'Voltar' }).click()
		await page.route(`${VAULT}/**`, (route) => route.fulfill({ status: 204 }))
		await ssoButton(page).click()
		await expect.poll(() => page.evaluate(() => {
			const attempt = JSON.parse(sessionStorage.getItem('cloudwarden.sso.pending') ?? '{}') as { expected?: string; verifier?: string }
			return attempt.verifier === 'b'.repeat(43) ? undefined : attempt.expected
		})).toBe(SSO_EMAIL)
	})

	test('login por senha recusado pelo SSO_ONLY não é chamado de senha incorreta', async ({ page }) => {
		await openInSsoMode(page)
		await page.route('**/proxy/identity/connect/token', (route) => route.fulfill({ status: 400, json: { message: 'SSO sign-in is required' } }))
		await fillCredentials(page, ACCOUNTS.pbkdf2.email)
		await expect(page.getByText('Este servidor só aceita autenticação única.')).toBeVisible({ timeout: 60_000 })
		await expect(page.getByText('E-mail ou senha mestra incorretos.')).toHaveCount(0)
	})

	test('SSO_ONLY sem e-mail institucional avisa em vez de oferecer a senha', async ({ page }) => {
		await openInSsoMode(page, '', '', { mode: 'missing_email', ssoOnly: true })
		await expect(page.getByText('A autenticação única precisa de um e-mail institucional')).toBeVisible()
		await expect(page.getByLabel('Senha mestra')).toHaveCount(0)
		await expect(ssoButton(page)).toHaveCount(0)
	})

	test('SSO desligado no servidor deixa só o login convencional', async ({ page }) => {
		await openInSsoMode(page, '', SSO_EMAIL, { mode: 'disabled' })
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(ssoButton(page)).toHaveCount(0)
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

	test('durante o retorno do SSO o formulário convencional some, e Voltar o traz de volta com o foco', async ({ page }) => {
		await returnFromSso(page, SSO_EMAIL, { access_token: 'a.b.c', UserDecryptionOptions: { HasMasterPassword: true } })
		// O formulário convencional continua montado, mas oculto: só o e-mail (fixo) do SSO aparece.
		const emails = page.getByLabel('E-mail', { exact: true }).filter({ visible: true })
		await expect(emails).toHaveCount(1)
		await expect(emails).toHaveValue(SSO_EMAIL)
		await expect(emails).not.toBeEditable()
		await expect(page.getByLabel('Senha mestra').filter({ visible: true })).toBeFocused()
		await expect(ssoButton(page)).toHaveCount(0)
		await page.getByRole('button', { name: 'Voltar' }).click()
		await expect(emails).toBeEditable()
		await expect(ssoButton(page)).toBeVisible()
		await expect(page.getByLabel('Senha mestra').filter({ visible: true })).toBeFocused()
	})

	test('depois de desbloquear pelo SSO e bloquear, as duas opções voltam', async ({ page }) => {
		const email = ACCOUNTS.pbkdf2.email
		// Um login real fornece a resposta de token (chaves e KDF) que o retorno simulado do SSO devolve.
		await openInSsoMode(page)
		const real = page.waitForResponse((r) => r.url().endsWith('/proxy/identity/connect/token') && r.ok())
		await fillCredentials(page, email)
		const token = await (await real).json() as Record<string, unknown>
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 60_000 })

		await returnFromSso(page, email, { ...token, UserDecryptionOptions: { HasMasterPassword: true } })
		await page.getByLabel('Senha mestra').filter({ visible: true }).fill(password())
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await page.getByRole('button', { name: 'Bloquear', exact: true }).click({ timeout: 60_000 })
		await expect(page.getByLabel('E-mail', { exact: true })).toBeEditable()
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(ssoButton(page)).toBeVisible()
	})

	test('ir para o SSO apaga a senha digitada e trava o login convencional', async ({ page }) => {
		// 204: o navegador fica na página, como enquanto o provedor ainda não respondeu.
		await page.route(`${VAULT}/**`, (route) => route.fulfill({ status: 204 }))
		await page.clock.install()
		await openInSsoMode(page)
		await page.getByLabel('Senha mestra').fill('digitada-antes')
		await ssoButton(page).click()
		await expect(page.getByLabel('Senha mestra')).toHaveValue('')
		await expect(page.getByRole('button', { name: 'Desbloquear', exact: true })).toBeDisabled()
		await expect(page.getByLabel('Senha mestra')).toBeDisabled()
		// A página não saiu: depois de um tempo os dois logins voltam a funcionar.
		await page.clock.fastForward(20_000)
		await expect(page.getByLabel('Senha mestra')).toBeEnabled()
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(ssoButton(page)).toBeEnabled()
	})

	test('enviar o login convencional limpa o erro antigo do SSO', async ({ page }) => {
		await openInSsoMode(page, '#cloudwarden-sso?code=x&state=y')
		const stale = page.getByText('A sessão SSO expirou. Inicie novamente.')
		await expect(stale).toBeVisible()
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.pbkdf2.email)
		await page.getByLabel('Senha mestra').fill('senha-errada')
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(page.getByText('E-mail ou senha mestra incorretos.')).toBeVisible({ timeout: 60_000 })
		await expect(stale).toHaveCount(0)
	})
})
