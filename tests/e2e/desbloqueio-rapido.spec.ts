// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Desbloqueio rápido (issue 25) com o autenticador virtual do Chromium (CDP), que implementa o PRF de verdade.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, chooseOption, itemButton, lockVault, password, unlock, unlockedUi } from './helpers'

async function virtualAuthenticator(page: Page) {
	const cdp = await page.context().newCDPSession(page)
	await cdp.send('WebAuthn.enable')
	const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
	})
	return { credentials: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const records = (page: Page) => page.evaluate(() => new Promise<number>((resolve) => {
	const req = indexedDB.open('cloudwarden', 1)
	req.onupgradeneeded = () => { req.result.createObjectStore('quickUnlock', { keyPath: ['owner', 'account'] }) }
	req.onsuccess = () => {
		const count = req.result.transaction('quickUnlock').objectStore('quickUnlock').count()
		count.onsuccess = () => { resolve(count.result); req.result.close() }
	}
}))

async function enable(page: Page) {
	await chooseOption(page, 'Ativar desbloqueio rápido')
	const dialog = page.getByRole('dialog')
	await dialog.getByLabel('Senha mestra').fill(password())
	await dialog.getByRole('button', { name: 'Continuar', exact: true }).click()
	await dialog.getByRole('button', { name: 'Criar passkey', exact: true }).click()
	await expect(page.getByText('Desbloqueio rápido ativado neste dispositivo.')).toBeVisible()
}

test.describe('desbloqueio rápido', () => {
	test('ativar, bloquear, reabrir com a passkey e desativar', async ({ page }) => {
		test.setTimeout(240_000) // vários desbloqueios completos num só teste
		const authenticator = await virtualAuthenticator(page)
		await unlock(page, ACCOUNTS.pbkdf2.email)
		const count = await page.locator('button.item').count()

		// Senha errada: nem credencial nem registro.
		await chooseOption(page, 'Ativar desbloqueio rápido')
		const dialog = page.getByRole('dialog')
		await dialog.getByLabel('Senha mestra').fill('senha-errada')
		await dialog.getByRole('button', { name: 'Continuar', exact: true }).click()
		await expect(dialog.getByText('Senha mestra incorreta.')).toBeVisible()
		expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([])
		await page.keyboard.press('Escape')
		await expect(dialog).toBeHidden()
		expect(await authenticator.credentials()).toHaveLength(0)
		expect(await records(page)).toBe(0)

		await enable(page)
		expect(await authenticator.credentials()).toHaveLength(1)
		expect(await records(page)).toBe(1)

		await lockVault(page)
		const quick = button(page, 'Desbloquear com passkey')
		await expect(quick).toBeVisible()
		expect((await new AxeBuilder({ page }).include('#cloudwarden').include('.cloudwarden').analyze()).violations).toEqual([])
		await quick.click()
		await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })
		await expect(page.locator('button.item')).toHaveCount(count)
		await expect(itemButton(page, 'GitHub (teste)')).toBeVisible()

		// Página recarregada (outra sessão do navegador): o registro persiste.
		await page.reload()
		await button(page, 'Desbloquear com passkey').click()
		await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })

		// Pedido cancelado no autenticador: continua bloqueado e o registro fica. (Simulado: o autenticador virtual do
		// Chromium fica bloqueado depois de uma verificação recusada.)
		await lockVault(page)
		await page.evaluate(() => {
			const get = navigator.credentials.get.bind(navigator.credentials)
			navigator.credentials.get = () => {
				navigator.credentials.get = get
				return Promise.reject(new DOMException('cancelled', 'NotAllowedError'))
			}
		})
		await button(page, 'Desbloquear com passkey').click()
		await expect(page.getByText('O pedido da passkey foi cancelado ou expirou.')).toBeVisible()
		await expect(unlockedUi(page)).toBeHidden()
		expect(await records(page)).toBe(1)
		await button(page, 'Desbloquear com passkey').click()
		await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })

		await chooseOption(page, 'Desativar desbloqueio rápido')
		await expect(page.getByText('Desbloqueio rápido desativado neste dispositivo.')).toBeVisible()
		await expect(unlockedUi(page)).toBeFocused()
		expect(await records(page)).toBe(0)
		await lockVault(page)
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(button(page, 'Desbloquear com passkey')).toBeHidden()
	})

	test('sem PRF anunciado a opção não aparece', async ({ page }) => {
		await page.addInitScript(() => {
			(window.PublicKeyCredential as unknown as { getClientCapabilities: () => Promise<object> }).getClientCapabilities = async () => ({ 'extension:prf': false })
		})
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await unlockedUi(page).click()
		await expect(page.getByRole('menuitem', { name: 'Gerador', exact: true })).toBeVisible()
		await expect(page.getByRole('menuitem', { name: 'Ativar desbloqueio rápido' })).toHaveCount(0)
	})
})
