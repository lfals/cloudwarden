// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Fluxos ponta a ponta no navegador real: login (PBKDF2, Argon2id, 2FA), lista, copiar, TOTP, bloquear,
// auto-lock, criar/editar/lixeira/excluir e acessibilidade (axe). Pré-requisito: scripts/e2e-setup.sh.
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { ACCOUNTS, clearMailbox, fillCredentials, itemButton, latestEmailCode, mailCount, openApp, totpCodes, totpSecret, unlock } from './helpers'

// Regras fora do escopo do app (elementos do próprio Nextcloud).
const axe = (page: import('@playwright/test').Page) => new AxeBuilder({ page })
	.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
	.disableRules(['region'])
	.exclude('#unified-search-trigger')

test.describe('login e leitura', () => {
	test('PBKDF2: lista, copiar a senha e bloquear', async ({ page }) => {
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await expect(page.getByText('6 itens')).toBeVisible()
		await itemButton(page, 'GitHub (teste)').click()
		await expect(page.getByRole('heading', { name: 'GitHub (teste)' })).toBeVisible()
		await page.getByRole('button', { name: 'Copiar Senha' }).click()
		await expect(page.getByRole('button', { name: 'Copiar Senha' })).toContainText('Copiado')
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('s3nha-fict1cia!')
		await page.getByRole('button', { name: 'Bloquear', exact: true }).click()
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(page.locator('button.item')).toHaveCount(0)
	})

	test('limpa a área de transferência após 30 s, mas não apaga o que o usuário copiou depois', async ({ page }) => {
		await page.clock.install()
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await itemButton(page, 'GitHub (teste)').click()
		await page.getByRole('button', { name: 'Copiar Senha' }).click()
		await expect(page.getByRole('button', { name: 'Copiar Senha' })).toContainText('Copiado')
		await page.clock.fastForward('00:31')
		await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('')

		// De novo, agora com algo copiado pelo usuário (fora do app) antes dos 30 s.
		await page.getByRole('button', { name: 'Copiar Senha' }).click()
		await page.evaluate(() => navigator.clipboard.writeText('texto do usuário'))
		await page.clock.fastForward('00:31')
		await page.waitForTimeout(500)
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('texto do usuário')
	})

	test('Argon2id: desbloqueia e lista os itens', async ({ page }) => {
		await unlock(page, ACCOUNTS.argon2.email)
		await expect(page.getByText('6 itens')).toBeVisible()
	})

	test('senha errada mostra o erro e não desbloqueia', async ({ page }) => {
		await openApp(page)
		await page.getByLabel('E-mail', { exact: true }).fill(ACCOUNTS.pbkdf2.email)
		await page.getByLabel('Senha mestra').fill('senha-errada-123')
		await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
		await expect(page.getByText('E-mail ou senha mestra incorretos.')).toBeVisible()
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toHaveCount(0)
	})

	test('2FA: código errado é recusado e o código certo desbloqueia', async ({ page }) => {
		await openApp(page)
		await fillCredentials(page, ACCOUNTS.twoFactor.email)
		const code = page.getByLabel('Código de verificação')
		await expect(code).toBeVisible({ timeout: 60_000 })
		await code.fill('000000')
		await page.getByRole('button', { name: 'Verificar', exact: true }).click()
		await expect(page.getByText('Código inválido ou expirado. Tente o próximo código do app.')).toBeVisible()
		// O Vaultwarden aceita a janela atual e as vizinhas; o código recusado acima não conta como tentativa válida.
		let ok = false
		for (const c of totpCodes(totpSecret())) {
			await code.fill(c)
			await page.getByRole('button', { name: 'Verificar', exact: true }).click()
			try { await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 20_000 }); ok = true; break } catch { /* tenta o próximo */ }
		}
		expect(ok, 'nenhum código TOTP foi aceito').toBe(true)
	})

	test('2FA por e-mail: o código é enviado sozinho, o errado é recusado e o certo desbloqueia', async ({ page }) => {
		await clearMailbox()
		await openApp(page)
		await fillCredentials(page, ACCOUNTS.emailTwoFactor.email)
		await expect(page.getByText('Enviamos um código de 6 dígitos para e2*******@exemplo.com')).toBeVisible({ timeout: 60_000 })
		const code = page.getByLabel('Código de verificação')
		await code.fill('000000')
		await page.getByRole('button', { name: 'Verificar', exact: true }).click()
		await expect(page.getByText('Código inválido ou expirado. Peça um novo código por e-mail.')).toBeVisible()
		await code.fill(await latestEmailCode())
		await page.getByRole('button', { name: 'Verificar', exact: true }).click()
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 30_000 })
		await expect(page.getByText('6 itens')).toBeVisible()
	})

	test('2FA por e-mail: reenviar o código manda um novo e-mail e o novo código funciona', async ({ page }) => {
		await clearMailbox()
		await openApp(page)
		await fillCredentials(page, ACCOUNTS.emailTwoFactor.email)
		await expect(page.getByLabel('Código de verificação')).toBeVisible({ timeout: 60_000 })
		await latestEmailCode(1)
		await page.getByRole('button', { name: 'Reenviar código por e-mail' }).click()
		await expect(page.getByText('Enviamos um novo código para e2*******@exemplo.com')).toBeVisible({ timeout: 30_000 })
		await expect.poll(mailCount).toBe(2) // o reenvio chegou
		await page.getByLabel('Código de verificação').fill(await latestEmailCode(2))
		await page.getByRole('button', { name: 'Verificar', exact: true }).click()
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 30_000 })
	})

	test('lembrar este dispositivo: depois de bloquear, o desbloqueio não pede mais o código', async ({ page }) => {
		await clearMailbox()
		await openApp(page)
		await fillCredentials(page, ACCOUNTS.emailTwoFactor.email)
		await page.getByLabel('Código de verificação').fill(await latestEmailCode())
		await page.getByText('Lembrar este dispositivo por 30 dias').click() // o input do NcCheckboxRadioSwitch fica sob o rótulo
		await expect(page.getByRole('checkbox', { name: 'Lembrar este dispositivo por 30 dias' })).toBeChecked()
		await page.getByRole('button', { name: 'Verificar', exact: true }).click()
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 30_000 })

		await page.getByRole('button', { name: 'Bloquear', exact: true }).click()
		await clearMailbox()
		await fillCredentials(page, ACCOUNTS.emailTwoFactor.email)
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 30_000 })
		expect(await mailCount(), 'nenhum e-mail: o token do dispositivo dispensou o segundo fator').toBe(0)
	})

	test('item com TOTP mostra o código correto', async ({ page }) => {
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await itemButton(page, 'GitHub (teste)').click()
		const row = page.locator('.totp')
		await expect(row).toBeVisible()
		const shown = (await row.locator('.row__value').innerText()).replace(/\s/g, '')
		expect(totpCodes('JBSWY3DPEHPK3PXP')).toContain(shown)
	})

	test('auto-lock: bloqueia após 15 minutos de inatividade', async ({ page }) => {
		await page.clock.install()
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await page.clock.fastForward('16:00')
		await expect(page.getByLabel('Senha mestra')).toBeVisible()
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toHaveCount(0)
	})
})

test.describe('itens de organização', () => {
	test('aparecem com a organização, filtram por ela, copiam a senha e são somente leitura', async ({ page }) => {
		await unlock(page, ACCOUNTS.organization.email)
		await expect(page.getByText('8 itens')).toBeVisible() // 6 pessoais + 2 da organização
		const server = itemButton(page, 'Servidor de produção (org)')
		await expect(server).toContainText('Equipe de teste') // a organização aparece no subtítulo

		await page.getByRole('button', { name: 'Equipe de teste', exact: true }).click()
		await expect(page.getByText('2 itens')).toBeVisible()
		await expect(itemButton(page, 'Minha nota').or(itemButton(page, 'Nota segura'))).toHaveCount(0)

		await server.click()
		await expect(page.getByRole('heading', { name: 'Servidor de produção (org)' })).toBeVisible()
		await expect(page.getByText('Item da organização “Equipe de teste”. Somente leitura nesta versão.')).toBeVisible()
		await expect(page.getByText('Coleções: Infraestrutura.')).toBeVisible()
		// Nada que grave: itens de organização são lidos com a chave da organização.
		for (const name of ['Editar', 'Mover para a lixeira', '☆ Favoritar']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)

		await page.getByRole('button', { name: 'Copiar Senha' }).click()
		await expect(page.getByRole('button', { name: 'Copiar Senha' })).toContainText('Copiado')
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('senha-da-org-1')
		expect((await axe(page).analyze()).violations, 'detalhe do item da organização').toEqual([])

		// Clicar de novo no filtro volta a mostrar tudo.
		await page.getByRole('button', { name: 'Equipe de teste', exact: true }).click()
		await expect(page.getByText('8 itens')).toBeVisible()
	})
})

test.describe('chave SSH (tipo 5)', () => {
	test('aparece no cofre, mostra as chaves, copia e é somente leitura', async ({ page }) => {
		await unlock(page, ACCOUNTS.ssh.email)
		await expect(page.getByText('7 itens')).toBeVisible() // 6 do seed + a chave SSH
		await expect(page.getByText(/Tipo de item 5 não suportado/)).toHaveCount(0)

		await page.getByRole('button', { name: 'Chaves SSH', exact: true }).click()
		await expect(page.getByText('1 item')).toBeVisible()
		const item = itemButton(page, 'Chave SSH (teste)')
		await expect(item).toContainText('Chave SSH')
		await item.click()
		await expect(page.getByRole('heading', { name: 'Chave SSH (teste)' })).toBeVisible()
		await expect(page.getByText('Chaves SSH são somente leitura nesta versão.')).toBeVisible()
		for (const name of ['Editar', 'Mover para a lixeira', '☆ Favoritar']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)

		// Impressão digital e chave pública à vista; a privada fica oculta até pedir.
		await expect(page.getByText(/^SHA256:/)).toBeVisible()
		await expect(page.getByText(/^ssh-ed25519 /)).toBeVisible()
		await expect(page.getByText('-----BEGIN')).toHaveCount(0)
		await page.getByRole('button', { name: 'Mostrar Chave privada' }).click()
		await expect(page.getByText(/-----BEGIN (OPENSSH )?PRIVATE KEY-----/)).toBeVisible()

		await page.getByRole('button', { name: 'Copiar Chave pública' }).click()
		await expect(page.getByRole('button', { name: 'Copiar Chave pública' })).toContainText('Copiado')
		expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^ssh-ed25519 [A-Za-z0-9+/=]+$/)
		await page.getByRole('button', { name: 'Copiar Chave privada' }).click()
		expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^-----BEGIN (OPENSSH )?PRIVATE KEY-----/)
		expect((await axe(page).analyze()).violations, 'detalhe da chave SSH').toEqual([])
	})

	test('o filtro de chaves SSH só existe quando o cofre tem alguma', async ({ page }) => {
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await expect(page.getByRole('button', { name: 'Chaves SSH', exact: true })).toHaveCount(0)
	})
})

test.describe('anexos', () => {
	test('anexar, baixar com o conteúdo original e remover (pelo proxy do Nextcloud)', async ({ page }) => {
		const content = Buffer.concat([Buffer.from('relatório ção ü\n'), Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 256))])
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await itemButton(page, 'Sem TOTP').click()
		await expect(page.getByRole('heading', { name: 'Anexos' })).toBeVisible()

		// Anexar: o arquivo é cifrado no navegador e viaja como corpo bruto até o proxy.
		await page.locator('input[type=file]').setInputFiles({ name: 'relatório.bin', mimeType: 'application/octet-stream', buffer: content })
		await expect(page.getByText('Anexo “relatório.bin” adicionado.')).toBeVisible({ timeout: 30_000 })
		await expect(page.getByText('relatório.bin', { exact: true })).toBeVisible()
		expect((await axe(page).analyze()).violations, 'detalhe com anexo').toEqual([])

		// Baixar: o navegador recebe o arquivo decifrado, idêntico ao original.
		const downloadPromise = page.waitForEvent('download')
		await page.getByRole('button', { name: 'Baixar relatório.bin' }).click()
		const download = await downloadPromise
		expect(download.suggestedFilename()).toBe('relatório.bin')
		const received = await (await import('node:fs/promises')).readFile(await download.path())
		expect(received.equals(content)).toBe(true)

		// Remover, com confirmação.
		await page.getByRole('button', { name: 'Remover anexo relatório.bin' }).click()
		await page.getByRole('dialog').getByRole('button', { name: 'Remover anexo', exact: true }).click()
		await expect(page.getByText('Anexo removido.')).toBeVisible()
		await expect(page.getByText('relatório.bin', { exact: true })).toHaveCount(0)
	})

	test('item de organização: baixa o anexo (chave da organização), sem anexar nem remover', async ({ page }) => {
		await unlock(page, ACCOUNTS.organization.email)
		await itemButton(page, 'Servidor de produção (org)').click()
		await expect(page.getByRole('heading', { name: 'Anexos' })).toBeVisible()
		await expect(page.getByText('plano-da-equipe.txt', { exact: true })).toBeVisible()
		await expect(page.getByRole('button', { name: 'Adicionar anexo' })).toHaveCount(0)
		await expect(page.getByRole('button', { name: /^Remover anexo/ })).toHaveCount(0)

		const downloadPromise = page.waitForEvent('download')
		await page.getByRole('button', { name: 'Baixar plano-da-equipe.txt' }).click()
		const download = await downloadPromise
		expect(download.suggestedFilename()).toBe('plano-da-equipe.txt')
		expect(await (await import('node:fs/promises')).readFile(await download.path(), 'utf8')).toBe('plano da equipe: rotacionar as chaves\n')
	})

	test('arquivo acima de 25 MB é recusado no navegador, sem enviar nada', async ({ page }) => {
		let uploads = 0
		await page.route('**/attachment/**', (route) => { if (route.request().method() === 'POST') uploads++; return route.continue() })
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await itemButton(page, 'Sem TOTP').click()
		await page.locator('input[type=file]').setInputFiles({ name: 'grande.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(26 * 1024 * 1024) })
		await expect(page.getByText('O arquivo é grande demais (máximo de 25 MB)')).toBeVisible()
		expect(uploads).toBe(0)
	})
})

test.describe('refresh do token', () => {
	test('access token perto de expirar é renovado com o refresh token no servidor real', async ({ page }) => {
		// O Vaultwarden emite tokens de 2 h. Só o `expires_in` do login é reduzido (120 s); o refresh e todo o resto
		// são reais. O relógio avança 90 s (dentro do auto-lock de 15 min), o app passa a ver o token como quase vencido.
		await page.route('**/identity/connect/token**', async (route) => {
			if (!route.request().postData()?.includes('grant_type=password')) return route.continue()
			const res = await route.fetch()
			const body = await res.json()
			await route.fulfill({ response: res, json: { ...body, expires_in: 120 } })
		})
		await page.clock.install()
		await unlock(page, ACCOUNTS.pbkdf2.email)
		await itemButton(page, 'Sem TOTP').click()
		await page.clock.fastForward('01:30')

		const refreshRequest = page.waitForRequest((r) => r.postData()?.includes('grant_type=refresh_token') ?? false)
		const refreshResponse = page.waitForResponse((r) => r.request().postData()?.includes('grant_type=refresh_token') ?? false)
		await page.getByRole('button', { name: '☆ Favoritar' }).click() // uma escrita exige token válido
		await refreshRequest
		const res = await refreshResponse
		expect(res.status()).toBe(200)
		expect(typeof (await res.json()).access_token).toBe('string')
		await expect(page.getByText('Adicionado aos favoritos.')).toBeVisible()

		// Volta ao estado original, já com o token renovado.
		await page.getByRole('button', { name: '★ Favorito' }).click()
		await expect(page.getByText('Removido dos favoritos.')).toBeVisible()
	})
})

test.describe('escrita', () => {
	test('criar, editar, lixeira, restaurar e excluir definitivamente', async ({ page }) => {
		const name = `e2e-${Date.now()}`
		await unlock(page, ACCOUNTS.pbkdf2.email)

		await page.getByRole('button', { name: /^Novo$/ }).click()
		await page.getByRole('menuitem', { name: 'Login' }).click()
		await page.getByLabel('Nome', { exact: true }).fill(name)
		await page.getByRole('textbox', { name: 'Usuário', exact: true }).fill('usuario-e2e')
		await page.getByRole('textbox', { name: 'Senha', exact: true }).fill('senha-e2e-123')
		await page.getByRole('button', { name: 'Salvar', exact: true }).click()
		await expect(page.getByRole('heading', { name })).toBeVisible()

		await page.getByRole('button', { name: 'Editar', exact: true }).click()
		await page.getByLabel('Nome', { exact: true }).fill(`${name}-editado`)
		await page.getByRole('button', { name: 'Salvar', exact: true }).click()
		await expect(page.getByRole('heading', { name: `${name}-editado` })).toBeVisible()

		await page.getByRole('button', { name: 'Mover para a lixeira', exact: true }).click()
		await page.getByRole('button', { name: 'Lixeira', exact: true }).click()
		await itemButton(page, `${name}-editado`).click()
		await page.getByRole('button', { name: 'Restaurar', exact: true }).click()
		await page.getByRole('button', { name: 'Todos os itens', exact: true }).click()
		await itemButton(page, `${name}-editado`).click()

		await page.getByRole('button', { name: 'Mover para a lixeira', exact: true }).click()
		await page.getByRole('button', { name: 'Lixeira', exact: true }).click()
		await itemButton(page, `${name}-editado`).click()
		await page.getByRole('button', { name: 'Excluir definitivamente' }).click()
		await page.getByRole('dialog').getByRole('button', { name: 'Excluir definitivamente' }).click()
		await expect(itemButton(page, `${name}-editado`)).toHaveCount(0)
	})
})

test.describe('acessibilidade (axe)', () => {
	test('passo do segundo fator por e-mail sem violações', async ({ page }) => {
		await clearMailbox()
		await openApp(page)
		await fillCredentials(page, ACCOUNTS.emailTwoFactor.email)
		await expect(page.getByLabel('Código de verificação')).toBeVisible({ timeout: 60_000 })
		await expect(page.getByRole('button', { name: 'Reenviar código por e-mail' })).toBeVisible()
		expect((await axe(page).analyze()).violations).toEqual([])
	})

	test('desbloqueio, lista, detalhe e formulário sem violações', async ({ page }) => {
		await openApp(page)
		expect((await axe(page).analyze()).violations, 'tela de desbloqueio').toEqual([])
		await fillCredentials(page, ACCOUNTS.pbkdf2.email)
		await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 60_000 })
		expect((await axe(page).analyze()).violations, 'lista').toEqual([])
		await itemButton(page, 'GitHub (teste)').click()
		await expect(page.getByRole('heading', { name: 'GitHub (teste)' })).toBeVisible()
		expect((await axe(page).analyze()).violations, 'detalhe').toEqual([])
		await page.getByRole('button', { name: 'Editar', exact: true }).click()
		await expect(page.getByLabel('Nome', { exact: true })).toBeVisible()
		expect((await axe(page).analyze()).violations, 'formulário').toEqual([])
	})
})
