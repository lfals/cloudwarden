// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import * as OTPAuth from 'otpauth'

const state = (): { password: string; totpSecret: string } => JSON.parse(readFileSync(new URL('./.state.json', import.meta.url), 'utf8'))

export const ACCOUNTS = {
	pbkdf2: { email: 'e2e-pbkdf2@exemplo.com' },
	argon2: { email: 'e2e-argon@exemplo.com' },
	twoFactor: { email: 'e2e-2fa@exemplo.com' },
	emailTwoFactor: { email: 'e2e-email@exemplo.com' },
	organization: { email: 'e2e-org@exemplo.com' },
	ssh: { email: 'e2e-ssh@exemplo.com' },
}

const MAILPIT = process.env.CLOUDWARDEN_MAILPIT_URL ?? 'http://localhost:8025'

/** Quantos e-mails há na caixa de entrada do Mailpit (SMTP de teste do dev/compose.yaml). */
export async function mailCount(): Promise<number> {
	return ((await (await fetch(`${MAILPIT}/api/v1/messages`)).json()) as { total: number }).total
}

/** Esvazia a caixa de entrada do Mailpit. */
export async function clearMailbox(): Promise<void> {
	await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' })
}

/** Espera chegar o e-mail do Vaultwarden e devolve o código de 6 dígitos do mais recente. */
export async function latestEmailCode(minMessages = 1): Promise<string> {
	for (let i = 0; i < 40; i++) {
		const list = await (await fetch(`${MAILPIT}/api/v1/messages`)).json() as { total: number; messages: { ID: string }[] }
		if (list.total >= minMessages) {
			const msg = await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json() as { Text?: string }
			const m = msg.Text?.match(/\b(\d{6})\b/)
			if (m) return m[1]
		}
		await new Promise((r) => setTimeout(r, 500))
	}
	throw new Error('o e-mail com o código não chegou ao Mailpit')
}
export const password = (): string => state().password
export const totpSecret = (): string => state().totpSecret

/** Códigos TOTP aceitáveis agora (janela atual e vizinhas), para não depender do segundo exato. */
export function totpCodes(secret: string): string[] {
	const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30 })
	const now = Date.now()
	return [now - 30_000, now, now + 30_000].map((t) => totp.generate({ timestamp: t }))
}

/** Menu "Opções" no rodapé da barra lateral: só existe com o cofre desbloqueado. */
export const unlockedUi = (page: Page) => page.getByRole('button', { name: 'Opções', exact: true })

export async function chooseOption(page: Page, name: string): Promise<void> {
	await unlockedUi(page).click()
	await page.getByRole('menuitem', { name, exact: true }).click()
}

export const lockVault = (page: Page) => chooseOption(page, 'Bloquear')

/** Abre o app (a sessão do Nextcloud vem do storageState do global setup). */
export async function openApp(page: Page): Promise<void> {
	await page.goto('/index.php/apps/cloudwarden/')
	await expect(page.getByLabel('Senha mestra')).toBeVisible()
}

export async function fillCredentials(page: Page, email: string): Promise<void> {
	await page.getByLabel('E-mail', { exact: true }).fill(email)
	await page.getByLabel('Senha mestra').fill(password())
	await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
}

/** Abre o app e desbloqueia o cofre de uma conta sem 2FA. */
export async function unlock(page: Page, email: string): Promise<void> {
	await openApp(page)
	await fillCredentials(page, email)
	await expect(unlockedUi(page)).toBeVisible({ timeout: 60_000 })
}

export const itemButton = (page: Page, name: string) => page.locator('button.item', { hasText: name })
