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

// O autenticador virtual não se identifica (AAGUID desconhecido): o botão usa o nome genérico.
const QUICK = 'Desbloquear com passkey'
const DISABLED = 'Desbloqueio rápido desativado; use sua senha mestra.'
const DISMISSED = /^A passkey não foi usada\./
const HINT = 'Informe sua senha mestra para desbloquear.'
const USE_PASSWORD = 'Desbloquear com a senha mestra'

/** Abre as configurações do cofre e devolve o diálogo. */
async function settings(page: Page) {
	await chooseOption(page, 'Configurações')
	const dialog = page.getByRole('dialog', { name: 'Configurações do cofre' })
	await expect(dialog.getByRole('heading', { name: 'Desbloqueio rápido' })).toBeVisible()
	return dialog
}

const violations = async (page: Page, ...include: string[]) => {
	// A cor dos botões tem transição (primário → secundário quando o registro aparece): o axe mede só o estado final.
	await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity))
	let builder = new AxeBuilder({ page })
	for (const selector of include) builder = builder.include(selector)
	return (await builder.analyze()).violations
}

/** Todo pedido de passkey passa a ser recusado como se a pessoa cancelasse, contando as chamadas. */
const dismissAll = () => {
	(window as unknown as { prompts: number }).prompts = 0
	navigator.credentials.get = () => {
		(window as unknown as { prompts: number }).prompts++
		return Promise.reject(new DOMException('cancelled', 'NotAllowedError'))
	}
}
const prompts = (page: Page) => page.evaluate(() => (window as unknown as { prompts: number }).prompts)

/** A preferência da tentativa automática como está gravada no IndexedDB. */
const savedAuto = (page: Page) => page.evaluate(() => new Promise<boolean>((resolve) => {
	const req = indexedDB.open('cloudwarden', 1)
	req.onsuccess = () => {
		const all = req.result.transaction('quickUnlock').objectStore('quickUnlock').getAll()
		all.onsuccess = () => { resolve(all.result[0]?.auto === true); req.result.close() }
	}
}))

async function enable(page: Page) {
	await (await settings(page)).getByRole('button', { name: 'Ativar desbloqueio rápido', exact: true }).click()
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

		// Sem registro, a tela de bloqueio só tem o formulário.
		await lockVault(page)
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(button(page, QUICK)).toBeHidden()
		await unlock(page, ACCOUNTS.pbkdf2.email)

		// Senha errada: nem credencial nem registro.
		await (await settings(page)).getByRole('button', { name: 'Ativar desbloqueio rápido', exact: true }).click()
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
		const quick = button(page, QUICK)
		await expect(quick).toBeFocused()
		await expect(page.getByText('ou', { exact: true })).toBeVisible()
		await expect(button(page, USE_PASSWORD)).toBeVisible()
		await expect(page.getByLabel('Senha mestra')).toBeHidden()
		expect(await violations(page, '.cloudwarden')).toEqual([])
		// Tela estreita: o rótulo quebra linha em vez de ser cortado.
		await page.setViewportSize({ width: 320, height: 740 })
		for (const target of [quick, button(page, USE_PASSWORD)]) {
			expect(await target.locator('.button-vue__text').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
		}
		await page.setViewportSize({ width: 1280, height: 720 })
		await page.keyboard.press('Enter')
		await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })
		await expect(page.locator('button.item')).toHaveCount(count)
		await expect(itemButton(page, 'GitHub (teste)')).toBeVisible()

		// Página recarregada (outra sessão do navegador): o registro persiste.
		await page.reload()
		await button(page, QUICK).click()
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
		await button(page, USE_PASSWORD).click()
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		await expect(page.getByText(HINT)).toBeVisible()
		// Com o formulário aberto a passkey passa para baixo dele.
		expect((await button(page, QUICK).boundingBox())!.y).toBeGreaterThan((await button(page, 'Desbloquear').boundingBox())!.y)
		expect(await violations(page, '.cloudwarden')).toEqual([])
		await page.getByLabel('Senha mestra').fill('digitada-pela-metade')
		await button(page, QUICK).click()
		await expect(page.getByRole('status').filter({ hasText: DISMISSED })).toBeVisible()
		await expect(page.getByText(HINT)).toBeHidden()
		await expect(page.getByRole('alert')).toHaveCount(0)
		await expect(page.getByLabel('Senha mestra')).toHaveValue('digitada-pela-metade')
		await page.setViewportSize({ width: 320, height: 740 })
		expect(await button(page, QUICK).locator('.button-vue__text').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
		await page.setViewportSize({ width: 1280, height: 720 })
		await expect(unlockedUi(page)).toBeHidden()
		expect(await records(page)).toBe(1)
		expect(await violations(page, '.cloudwarden')).toEqual([])
		await button(page, QUICK).click()
		await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })

		// Configurações: o Esc fecha mesmo com o foco inicial no switch.
		await expect((await settings(page)).getByRole('switch')).toBeFocused()
		await page.keyboard.press('Escape')
		await expect(page.getByRole('dialog')).toBeHidden()
		await expect(unlockedUi(page)).toBeFocused()

		// Status, data e desativação com confirmação.
		const panel = await settings(page)
		await expect(panel.getByText(/^Ativado neste dispositivo desde \d+ de /)).toBeVisible()
		expect(await violations(page, '[role="dialog"]')).toEqual([])
		await panel.getByRole('button', { name: 'Desativar desbloqueio rápido', exact: true }).click()
		await expect(panel.getByRole('button', { name: 'Cancelar', exact: true })).toBeFocused()
		expect(await violations(page, '[role="dialog"]')).toEqual([])
		await panel.getByRole('button', { name: 'Cancelar', exact: true }).click()
		await expect(panel.getByRole('button', { name: 'Desativar desbloqueio rápido', exact: true })).toBeFocused()
		expect(await records(page)).toBe(1)
		await panel.getByRole('button', { name: 'Desativar desbloqueio rápido', exact: true }).click()
		await panel.getByRole('button', { name: 'Desativar', exact: true }).click()
		await expect(page.getByText('Desbloqueio rápido desativado neste dispositivo.')).toBeVisible()
		await expect(unlockedUi(page)).toBeFocused()
		expect(await records(page)).toBe(0)
		await lockVault(page)
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(button(page, QUICK)).toBeHidden()
	})

	test('depois do bloqueio por inatividade a passkey reabre e o prazo recomeça; item com reprompt pede a senha', async ({ page }) => {
		test.setTimeout(240_000)
		await virtualAuthenticator(page)
		await page.clock.install()
		// O seed não tem item com "pedir a senha mestra de novo": marca um deles na resposta do sync.
		await page.route('**/api/sync*', async (route) => {
			const response = await route.fetch()
			const data = await response.json()
			for (const cipher of data.ciphers) cipher.reprompt = 1
			await route.fulfill({ response, json: data })
		})
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await enable(page)

		for (let round = 0; round < 2; round++) {
			await page.clock.fastForward('16:00')
			await expect(button(page, USE_PASSWORD)).toBeVisible()
			await expect(page.locator('button.item')).toHaveCount(0)
			await button(page, QUICK).click()
			await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })
		}

		await page.locator('button.item').first().click()
		const confirm = page.getByLabel('Confirme a senha mestra para abrir este item')
		await expect(confirm).toBeVisible()
		await confirm.fill(password())
		await button(page, 'Confirmar').click()
		await expect(confirm).toBeHidden()
	})

	test('refresh token recusado: apaga o registro, avisa e mantém o que foi digitado', async ({ page }) => {
		await virtualAuthenticator(page)
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await enable(page)
		await lockVault(page)
		await page.route('**/identity/connect/token', (route) => route.fulfill({ status: 400, json: { error: 'invalid_grant' } }))
		await button(page, USE_PASSWORD).click()
		await page.getByLabel('Senha mestra').fill('digitada-pela-metade')
		await button(page, QUICK).click()
		await expect(page.getByRole('alert').filter({ hasText: DISABLED })).toBeVisible()
		await expect(page.getByText(HINT)).toBeHidden()
		await expect(button(page, QUICK)).toBeHidden()
		await expect(page.getByLabel('Senha mestra')).toHaveValue('digitada-pela-metade')
		expect(await records(page)).toBe(0)
		expect(await violations(page, '.cloudwarden')).toEqual([])
	})

	test('registro invalidado abre o formulário mesmo que sobre o de outra conta', async ({ page }) => {
		await virtualAuthenticator(page)
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await enable(page)
		await page.evaluate(() => new Promise<void>((resolve) => {
			const req = indexedDB.open('cloudwarden', 1)
			req.onsuccess = () => {
				const tx = req.result.transaction('quickUnlock', 'readwrite')
				const store = tx.objectStore('quickUnlock')
				const all = store.getAll()
				all.onsuccess = () => store.put({ ...all.result[0], account: 'outra-conta' })
				tx.oncomplete = () => { req.result.close(); resolve() }
			}
		}))
		await lockVault(page)
		await page.route('**/identity/connect/token', (route) => route.fulfill({ status: 400, json: { error: 'invalid_grant' } }))
		await button(page, QUICK).click()
		await expect(page.getByRole('alert').filter({ hasText: DISABLED })).toBeVisible()
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
		expect(await records(page)).toBe(1)
		// Tentar a passkey que sobrou e cancelar não recolhe o formulário.
		await page.evaluate(dismissAll)
		await button(page, QUICK).click()
		await expect(page.getByRole('status').filter({ hasText: DISMISSED })).toBeVisible()
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
	})

	test('tentativa automática: uma vez ao abrir o app, nunca depois de um bloqueio', async ({ page }) => {
		test.setTimeout(240_000)
		await virtualAuthenticator(page)
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await enable(page)
		const panel = await settings(page)
		const auto = panel.getByRole('switch', { name: 'Tentar o desbloqueio rápido automaticamente ao abrir o aplicativo' })
		await expect(auto).not.toBeChecked()
		await auto.focus()
		await page.keyboard.press('Space')
		await expect(auto).toBeChecked()
		await expect(auto).toBeFocused()
		// Gravação que falha: o checkbox volta ao que está salvo. (Antes, espera a gravação que deu certo terminar.)
		await expect.poll(() => savedAuto(page)).toBe(true)
		await page.evaluate(() => {
			const put = IDBObjectStore.prototype.put
			IDBObjectStore.prototype.put = function() {
				IDBObjectStore.prototype.put = put
				throw new DOMException('quota', 'QuotaExceededError')
			}
		})
		await page.keyboard.press('Space')
		await expect(panel.getByRole('alert')).toBeVisible()
		await expect(auto).toBeChecked()
		// Duas falhas seguidas (clique duplo): continua mostrando o que está salvo.
		await page.evaluate(() => {
			const put = IDBObjectStore.prototype.put
			let left = 2
			IDBObjectStore.prototype.put = function() {
				if (--left === 0) IDBObjectStore.prototype.put = put
				throw new DOMException('quota', 'QuotaExceededError')
			}
		})
		await page.keyboard.press('Space')
		await page.keyboard.press('Space')
		await expect(panel.getByRole('alert')).toBeVisible()
		await expect(auto).toBeChecked()
		await page.keyboard.press('Escape')
		await expect(panel).toBeHidden()

		await page.reload()
		await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })

		// Dispensada: uma chamada só, mensagem neutra (sem alerta) e o registro fica.
		await page.addInitScript(dismissAll)
		await page.reload()
		await expect(button(page, QUICK)).toBeFocused()
		await expect.poll(() => prompts(page)).toBe(1)
		await page.waitForTimeout(1_000)
		expect(await prompts(page)).toBe(1)
		await expect(page.getByRole('alert')).toHaveCount(0)
		await expect(page.getByRole('status').filter({ hasText: DISMISSED })).toBeVisible()
		expect(await records(page)).toBe(1)

		// Entrar com a senha e bloquear não dispara um pedido novo.
		await button(page, USE_PASSWORD).click()
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.pbkdf2.email)
		await page.getByLabel('Senha mestra').fill(password())
		await button(page, 'Desbloquear').click()
		await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })
		await lockVault(page)
		await expect(button(page, QUICK)).toBeFocused()
		expect(await prompts(page)).toBe(1)
	})

	test('registro de um navegador que perdeu o PRF ainda pode ser desativado', async ({ page }) => {
		await virtualAuthenticator(page)
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await enable(page)
		await page.addInitScript(() => {
			(window.PublicKeyCredential as unknown as { getClientCapabilities: () => Promise<object> }).getClientCapabilities = async () => ({ 'extension:prf': false })
		})
		await unlock(page, ACCOUNTS.pbkdf2.email)
		const panel = await settings(page)
		await panel.getByRole('button', { name: 'Desativar desbloqueio rápido', exact: true }).click()
		await panel.getByRole('button', { name: 'Desativar', exact: true }).click()
		await expect(page.getByText('Desbloqueio rápido desativado neste dispositivo.')).toBeVisible()
		expect(await records(page)).toBe(0)
	})

	test('sem PRF anunciado as configurações dizem que não está disponível', async ({ page }) => {
		await page.addInitScript(() => {
			(window.PublicKeyCredential as unknown as { getClientCapabilities: () => Promise<object> }).getClientCapabilities = async () => ({ 'extension:prf': false })
		})
		await unlock(page, ACCOUNTS.pbkdf2.email)
		const dialog = await settings(page)
		await expect(dialog.getByText('O desbloqueio rápido não está disponível neste navegador ou neste endereço.')).toBeVisible()
		await expect(dialog.getByRole('button', { name: 'Ativar desbloqueio rápido' })).toHaveCount(0)
	})

	test('o administrador desliga o recurso: o registro é apagado e a opção some', async ({ page }) => {
		test.setTimeout(180_000)
		const allow = async (enabled: boolean) => {
			await page.goto('/index.php/settings/admin/cloudwarden')
			const toggle = page.getByRole('switch', { name: /^Permitir desbloqueio rápido/ })
			if (await toggle.isChecked() === enabled) return
			const saved = page.waitForResponse((r) => r.url().endsWith('/apps/cloudwarden/settings/quick-unlock') && r.request().method() === 'POST')
			await page.getByText(/^Permitir desbloqueio rápido/).click()
			expect((await saved).status()).toBe(200)
			await expect(toggle).toBeChecked({ checked: enabled })
		}
		await virtualAuthenticator(page)
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await enable(page)
		try {
			// Falha ao salvar pelo teclado: o checkbox nativo volta ao que o servidor tem.
			await page.goto('/index.php/settings/admin/cloudwarden')
			const toggle = page.getByRole('switch', { name: /^Permitir desbloqueio rápido/ })
			await page.route('**/apps/cloudwarden/settings/quick-unlock', (route) => route.fulfill({ status: 500, body: '' }))
			await toggle.press('Space')
			await expect(page.getByText('Não foi possível salvar.', { exact: true })).toBeVisible()
			await expect(toggle).toBeChecked()
			await page.unroute('**/apps/cloudwarden/settings/quick-unlock')

			await allow(false)
			expect(await violations(page, '.quick-unlock-settings')).toEqual([])
			await unlock(page, ACCOUNTS.pbkdf2.email)
			await expect.poll(() => records(page)).toBe(0)
			const dialog = await settings(page)
			await expect(dialog.getByText('O administrador desativou o desbloqueio rápido.')).toBeVisible()
			await expect(dialog.getByRole('button', { name: 'Ativar desbloqueio rápido' })).toHaveCount(0)
			await page.keyboard.press('Escape')
			await lockVault(page)
			await expect(button(page, QUICK)).toHaveCount(0)
		} finally {
			await allow(true)
		}
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await expect((await settings(page)).getByRole('button', { name: 'Ativar desbloqueio rápido', exact: true })).toBeVisible()
	})
})
