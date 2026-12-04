// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// "Lembrar e-mail neste dispositivo" (issue 29). O usuário do Nextcloud do E2E é `admin` (storageState).
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, fillCredentials, openApp, password, totpCodes, totpSecret } from './helpers'

const KEY = 'cloudwarden.lastEmail.admin'
const NC_EMAIL = 'admin@exemplo.com' // e-mail do admin no Nextcloud (scripts/e2e-setup.sh), usado quando nada foi lembrado
const stored = (page: Page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('cloudwarden.lastEmail.'))))
const lockedUi = (page: Page) => page.getByRole('button', { name: 'Bloquear', exact: true })
const appKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cloudwarden.')).sort())
const remember = (page: Page) => page.getByLabel('Lembrar e-mail neste dispositivo')

test.describe('lembrar e-mail', () => {
	test('marcado: grava, e ao bloquear o e-mail volta preenchido com o foco na senha', async ({ page }) => {
		await openApp(page)
		await expect(remember(page)).not.toBeChecked()
		const typed = ACCOUNTS.pbkdf2.email.toUpperCase()
		await page.getByLabel('E-mail', { exact: true }).fill(typed)
		await page.getByLabel('Senha mestra').fill(password())
		await remember(page).check({ force: true })
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(lockedUi(page)).toBeVisible({ timeout: 60_000 })
		// Além do identificador de dispositivo que o login já guardava, a única chave nova é a do e-mail.
		expect(await appKeys(page)).toEqual(['cloudwarden.deviceIdentifier', KEY])
		expect(await stored(page)).toEqual({ [KEY]: ACCOUNTS.pbkdf2.email }) // só o e-mail, normalizado; nada mais

		await lockedUi(page).click()
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(typed) // o que foi digitado segue no campo
		await expect(page.getByLabel('Senha mestra')).toHaveValue('')
		await expect(remember(page)).toBeChecked()

		// Em outra carga da página (outro dia): continua lá, e o campo segue editável.
		await page.reload()
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(ACCOUNTS.pbkdf2.email)
		await expect(remember(page)).toBeChecked()
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.argon2.email)
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(ACCOUNTS.argon2.email)
	})

	test('sem marcar: nada é gravado', async ({ page }) => {
		await openApp(page)
		await fillCredentials(page, ACCOUNTS.pbkdf2.email)
		await expect(lockedUi(page)).toBeVisible({ timeout: 60_000 })
		expect(await stored(page)).toEqual({})
		await lockedUi(page).click()
		await expect(page.getByLabel('Senha mestra')).toBeFocused() // o e-mail digitado segue no campo
		expect(await stored(page)).toEqual({})
	})

	test('desmarcar e logar remove o valor antigo', async ({ page }) => {
		await page.addInitScript((k) => localStorage.setItem(k, 'antigo@exemplo.com'), KEY)
		await openApp(page)
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue('antigo@exemplo.com')
		await expect(remember(page)).toBeChecked()
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.pbkdf2.email)
		await remember(page).uncheck({ force: true })
		await page.getByLabel('Senha mestra').fill(password())
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(lockedUi(page)).toBeVisible({ timeout: 60_000 })
		expect(await stored(page)).toEqual({})
	})

	test('falha de login não grava nada (senha errada e 2FA pendente)', async ({ page }) => {
		await openApp(page)
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.pbkdf2.email)
		await page.getByLabel('Senha mestra').fill('senha-errada')
		await remember(page).check({ force: true })
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(page.getByText('E-mail ou senha mestra incorretos.')).toBeVisible({ timeout: 60_000 })
		expect(await stored(page)).toEqual({})
		await expect(page.getByLabel('E-mail', { exact: true })).toBeFocused() // após o erro o foco volta ao e-mail

		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.twoFactor.email)
		await page.getByLabel('Senha mestra').fill(password())
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(page.getByLabel('Código de verificação')).toBeVisible({ timeout: 60_000 })
		expect(await stored(page)).toEqual({}) // passo do código: ainda não houve login
		await page.getByRole('button', { name: 'Voltar', exact: true }).click()
		await expect(page.getByLabel('E-mail', { exact: true })).toBeFocused() // "Voltar" devolve o foco ao e-mail
		expect(await stored(page)).toEqual({})
		await page.getByLabel('Senha mestra').fill(password())
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(page.getByLabel('Código de verificação')).toBeVisible({ timeout: 60_000 })

		// Concluído o segundo fator, aí sim grava.
		// Janela atual, anterior e seguinte: o código pode ter sido usado por outro teste na mesma janela (replay).
		const [prev, now, next] = totpCodes(totpSecret())
		const invalid = page.getByText('Código inválido ou expirado.')
		let ok = false
		for (const code of [now, next, prev]) { // um código já usado (replay) falha: tenta a janela seguinte antes da anterior
			await page.getByLabel('Código de verificação').fill(code)
			await page.getByRole('button', { name: 'Verificar', exact: true }).click()
			await expect(lockedUi(page).or(invalid)).toBeVisible({ timeout: 30_000 })
			if (await lockedUi(page).isVisible()) { ok = true; break }
			expect(await stored(page)).toEqual({}) // código recusado: segue sem gravar
		}
		expect(ok).toBe(true)
		expect(await stored(page)).toEqual({ [KEY]: ACCOUNTS.twoFactor.email })
	})

	test('isolado por UID: o e-mail de outro usuário do Nextcloud não aparece', async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem('cloudwarden.lastEmail.outro', 'outro@exemplo.com'))
		await openApp(page)
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(NC_EMAIL) // cai no e-mail do Nextcloud, nunca no do "outro"
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(remember(page)).not.toBeChecked()
	})

	test('prioridade: o e-mail lembrado vence o do Nextcloud, e o campo segue editável', async ({ page }) => {
		await page.addInitScript((k) => localStorage.setItem(k, 'lembrado@exemplo.com'), KEY)
		await openApp(page)
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue('lembrado@exemplo.com')
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.argon2.email)
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(ACCOUNTS.argon2.email)
	})

	test('localStorage bloqueado: a tela funciona normalmente, só sem lembrar', async ({ page }) => {
		await page.addInitScript(() => {
			// Falha só nas chaves do app: bloquear o localStorage inteiro quebraria o próprio Nextcloud.
			for (const m of ['getItem', 'setItem', 'removeItem'] as const) {
				const orig = Storage.prototype[m] as (this: Storage, ...a: string[]) => unknown
				Storage.prototype[m] = function (this: Storage, k: string, ...rest: string[]) {
					if (String(k).startsWith('cloudwarden.')) throw new DOMException('bloqueado', 'SecurityError')
					return orig.call(this, k, ...rest)
				} as never
			}
		})
		await openApp(page)
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.pbkdf2.email)
		await page.getByLabel('Senha mestra').fill(password())
		await remember(page).check({ force: true })
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(lockedUi(page)).toBeVisible({ timeout: 60_000 })
		await lockedUi(page).click()
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await page.reload() // nada foi lembrado: volta o e-mail do Nextcloud, não o digitado; opção desmarcada
		await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(NC_EMAIL)
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(remember(page)).not.toBeChecked()
	})

	test('acessibilidade (axe) com a opção na tela', async ({ page }) => {
		await openApp(page)
		await expect(remember(page)).toBeVisible()
		const r = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
			.disableRules(['region'])
			.exclude('#unified-search-trigger')
			.analyze()
		expect(r.violations).toEqual([])
	})
})
