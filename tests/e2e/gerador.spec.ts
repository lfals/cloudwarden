// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Gerador de senha, frase e usuário/e-mail: dentro do formulário de item e avulso, na barra do cofre. Pré-requisito: scripts/e2e-setup.sh.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ACCOUNTS, chooseOption, unlock, unlockedUi } from './helpers'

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
		await gen.getByLabel('Comprimento').fill('32')
		await gen.getByRole('button', { name: 'Nome de usuário' }).click()
		await expect(gen.getByLabel('Separador')).toHaveValue('.')
		await gen.getByLabel('Formato').selectOption('catchall')
		await expect(gen.getByLabel('Domínio')).toHaveValue('meudominio.com')
		await gen.getByRole('button', { name: 'Senha', exact: true }).click()
		await expect(gen.getByLabel('Comprimento')).toHaveValue('32')

		await gen.getByRole('button', { name: 'Nome de usuário' }).click()
		const value = await output.innerText()
		await gen.getByRole('button', { name: 'Copiar', exact: true }).click()
		await expect(gen.locator('span[role=status]')).toHaveText('Copiado')
		expect(await clipboard(page)).toBe(value)
		await gen.getByRole('button', { name: 'Usar como usuário' }).click()
		await expect(page.getByRole('textbox', { name: 'Usuário', exact: true })).toHaveValue(value)
		await expect(gen).toHaveCount(0)
		await expect(page.getByRole('textbox', { name: 'Usuário', exact: true })).toBeFocused()

		await page.getByRole('button', { name: 'Gerar senha' }).click()
		await gen.getByRole('button', { name: 'Usar como senha' }).click()
		await expect(page.getByRole('textbox', { name: 'Senha', exact: true })).toBeFocused()
	})
})

/** O que a página guarda no navegador. As chaves `nextcloud_*` são do próprio Nextcloud (notificações, status) e mudam sozinhas. */
const stored = (page: Page) => page.evaluate(async () => {
	const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
	const idb: unknown[] = []
	for (const { name } of await indexedDB.databases()) {
		const db = await done(indexedDB.open(name!))
		for (const store of db.objectStoreNames) {
			const s = db.transaction(store).objectStore(store)
			idb.push([name, store, await done(s.getAllKeys()), await done(s.getAll())])
		}
		db.close()
	}
	const own = (s: Storage) => Object.entries({ ...s }).filter(([k]) => !k.startsWith('nextcloud_')).sort()
	return JSON.stringify({ local: own(localStorage), session: own(sessionStorage), idb })
})

test.describe('gerador avulso', () => {
	const item = (page: Page) => page.getByRole('menuitem', { name: 'Gerador', exact: true })
	/** Pelo teclado, a partir do botão "Opções" focado. */
	const openByKey = async (page: Page, key: string) => { await unlockedUi(page).press(key); await item(page).press(key) }
	const dialog = (page: Page) => page.getByRole('dialog', { name: 'Gerador' })
	/** O foco só entra no diálogo ao fim da animação; antes disso o axe mediria cores ainda transparentes. */
	const opened = async (page: Page) => {
		await expect(dialog(page)).toBeVisible()
		await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role=dialog]')))).toBe(true)
	}
	/** Fechado de fato: fora do DOM (inclusive depois da animação de saída) e com o foco de volta no botão. */
	const closed = async (page: Page) => {
		await expect(page.locator('[role=dialog]')).toHaveCount(0)
		await expect(unlockedUi(page)).toBeFocused()
	}
	const open = async (page: Page) => { await chooseOption(page, 'Gerador'); await opened(page) }

	test('abre por mouse e teclado; Esc fecha e o foco volta ao botão', async ({ page }) => {
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await open(page)
		await page.keyboard.press('Escape')
		await closed(page)

		for (const key of ['Enter', 'Space']) {
			await openByKey(page, key)
			await opened(page)
			await page.keyboard.press('Escape')
			await closed(page)
		}

		// Esc com o foco num campo de texto também fecha.
		await open(page)
		await dialog(page).getByRole('button', { name: 'Frase secreta' }).click()
		await dialog(page).getByLabel('Separador').press('Escape')
		await closed(page)

		// E o botão de fechar do próprio diálogo; reabrir sem esperar a animação de saída não é ignorado.
		await open(page)
		await dialog(page).getByRole('button', { name: 'Fechar' }).click()
		await expect(unlockedUi(page)).toBeFocused()
		await openByKey(page, 'Enter')
		await page.waitForTimeout(500)
		await opened(page)
		await dialog(page).getByRole('button', { name: 'Fechar' }).click()
		await closed(page)
	})

	test('três modos, copiar com limpeza automática e nada persistido', async ({ page }) => {
		await page.clock.install()
		await unlock(page, ACCOUNTS.pbkdf2.email)
		const before = await stored(page)
		await open(page)
		const output = dialog(page).locator('output')
		await expect(output).toHaveText(/^.{20}$/)
		expect((await axe(page).analyze()).violations, 'diálogo: senha').toEqual([])
		await dialog(page).getByRole('button', { name: 'Frase secreta' }).click()
		await expect(output).toHaveText(/^[a-z-]+$/)
		expect((await axe(page).analyze()).violations, 'diálogo: frase').toEqual([])
		await dialog(page).getByRole('button', { name: 'Nome de usuário' }).click()
		await expect(output).toContainText('@exemplo.com')
		expect((await axe(page).analyze()).violations, 'diálogo: usuário').toEqual([])

		const first = await output.innerText()
		await dialog(page).getByRole('button', { name: 'Gerar de novo' }).click()
		await expect(output).not.toHaveText(first)
		const value = await output.innerText()
		await dialog(page).getByRole('button', { name: 'Copiar', exact: true }).click()
		await expect(dialog(page).locator('span[role=status]')).toHaveText('Copiado')
		expect(await clipboard(page)).toBe(value)
		await page.clock.fastForward('00:31')
		await expect.poll(() => clipboard(page)).toBe('')

		// Ctrl+C sobre o valor também entra na limpeza automática, sem cancelar a pendente.
		await output.click()
		await page.keyboard.press('ControlOrMeta+c')
		await expect.poll(() => clipboard(page)).toBe(value)
		await page.clock.fastForward('00:31')
		await expect.poll(() => clipboard(page)).toBe('')

		await page.keyboard.press('Escape')
		await closed(page)
		expect(await stored(page)).toBe(before)
		const everything = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))
		for (const generated of [first, value]) expect(everything).not.toContain(generated)
	})

	test('mínimos: erro no campo certo, campo desligado com o tipo e opções que não se movem ao copiar', async ({ page }) => {
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await open(page)
		const digits = dialog(page).getByLabel('Mínimo de números')
		const options = dialog(page).getByRole('heading', { name: 'Opções' })
		await digits.fill('9')
		await expect(dialog(page).locator('output')).toHaveText(/(\D*\d){9}/)
		const before = (await options.boundingBox())!.y
		await dialog(page).getByRole('button', { name: 'Copiar', exact: true }).click()
		await expect(dialog(page).locator('span[role=status]')).toHaveText('Copiado')
		expect((await options.boundingBox())!.y).toBe(before)

		await digits.fill('10')
		await expect(digits).toHaveAttribute('aria-invalid', 'true')
		await expect(digits).toHaveAccessibleDescription('Informe um número inteiro entre 1 e 9.')
		await expect(dialog(page).getByLabel('Mínimo de caracteres especiais')).toHaveAttribute('aria-invalid', 'false')
		const tops = await Promise.all(['Mínimo de números', 'Mínimo de caracteres especiais'].map(async (n) => (await dialog(page).getByLabel(n).boundingBox())!.y))
		expect(tops[0], 'inputs alinhados com um só campo inválido').toBe(tops[1])
		expect((await axe(page).analyze()).violations, 'diálogo: erro de mínimo').toEqual([])
		// Com os dois inválidos, cada campo descreve o próprio erro.
		const symbols = dialog(page).getByLabel('Mínimo de caracteres especiais')
		await symbols.fill('10')
		const ids = await Promise.all([digits, symbols].map((f) => f.getAttribute('aria-describedby')))
		expect(new Set(ids).size).toBe(2)
		await symbols.fill('1')
		await dialog(page).locator('.checkbox-content', { hasText: '0-9' }).click()
		await expect(digits).toBeDisabled()
		await expect(dialog(page).locator('output')).toHaveText(/^\D{20}$/)
		await expect(dialog(page).getByRole('checkbox', { name: 'Maiúsculas A-Z' })).toBeChecked()
	})

	test('criar item com a senha ou com o usuário gerado', async ({ page }) => {
		await unlock(page, ACCOUNTS.pbkdf2.email)
		const heading = page.getByRole('heading', { name: 'Novo item: login' })
		const username = page.getByRole('textbox', { name: 'Usuário', exact: true })
		const password = page.getByRole('textbox', { name: 'Senha', exact: true })
		const create = () => dialog(page).getByRole('button', { name: 'Criar item com este valor' })

		await open(page)
		const secret = await dialog(page).locator('output').innerText()
		await create().click()
		await expect(dialog(page)).toHaveCount(0)
		await page.waitForTimeout(500)
		await expect(heading).toBeFocused()
		await expect(password).toHaveValue(secret)
		await expect(username).toHaveValue('')

		// Com um item novo já aberto, o formulário é recriado com o valor no outro campo.
		await open(page)
		await dialog(page).getByRole('button', { name: 'Nome de usuário' }).click()
		const email = await dialog(page).locator('output').innerText()
		await create().click()
		await expect(heading).toBeFocused()
		await expect(username).toHaveValue(email)
		await expect(password).toHaveValue('')

		// O menu "Novo" continua abrindo o formulário vazio.
		await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
		await newLogin(page)
		await expect(username).toHaveValue('')
		await expect(password).toHaveValue('')
	})

	test('o auto-lock fecha o diálogo, descarta o valor e limpa a área de transferência', async ({ page }) => {
		await page.clock.install()
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await open(page)
		const value = await dialog(page).locator('output').innerText()
		// Copiado perto do fim do prazo: quem limpa o clipboard é o bloqueio, não o temporizador de 30 s.
		await page.clock.fastForward('14:50')
		await dialog(page).getByRole('button', { name: 'Copiar', exact: true }).evaluate((b: HTMLButtonElement) => b.click())
		await expect.poll(() => clipboard(page)).toBe(value)
		await page.clock.fastForward('00:15')
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(dialog(page)).toHaveCount(0)
		await expect(page.getByText(value)).toHaveCount(0)
		await expect.poll(() => clipboard(page)).toBe('')
		await expect(page.getByLabel('Senha mestra')).toBeFocused()
	})

	test('tela estreita: o diálogo cabe sem rolagem horizontal', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 })
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await open(page)
		for (const mode of ['Senha', 'Frase secreta', 'Nome de usuário']) {
			await dialog(page).getByRole('button', { name: mode, exact: true }).click()
			const overflow = await dialog(page).evaluate((el) => [el, ...el.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().width > 1 && (e.getBoundingClientRect().right > window.innerWidth + 1 || e.getBoundingClientRect().left < -1)).map((e) => e.className))
			expect(overflow, mode).toEqual([])
		}
		expect((await axe(page).analyze()).violations).toEqual([])
	})
})
