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
}
export const password = (): string => state().password
export const totpSecret = (): string => state().totpSecret

/** Códigos TOTP aceitáveis agora (janela atual e vizinhas), para não depender do segundo exato. */
export function totpCodes(secret: string): string[] {
	const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30 })
	const now = Date.now()
	return [now - 30_000, now, now + 30_000].map((t) => totp.generate({ timestamp: t }))
}

/** Abre o app (a sessão do Nextcloud vem do storageState do global setup). */
export async function openApp(page: Page): Promise<void> {
	await page.goto('/index.php/apps/cofre/')
	await expect(page.getByLabel('Senha mestra')).toBeVisible()
}

export async function fillCredentials(page: Page, email: string): Promise<void> {
	await page.getByLabel('E-mail').fill(email)
	await page.getByLabel('Senha mestra').fill(password())
	await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
}

/** Abre o app e desbloqueia o cofre de uma conta sem 2FA. */
export async function unlock(page: Page, email: string): Promise<void> {
	await openApp(page)
	await fillCredentials(page, email)
	await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible({ timeout: 60_000 })
}

export const itemButton = (page: Page, name: string) => page.locator('button.item', { hasText: name })
