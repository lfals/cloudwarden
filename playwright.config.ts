// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from '@playwright/test'

// Roda contra o Nextcloud de dev (dev/compose.yaml) com o app instalado. Prepare com scripts/e2e-setup.sh.
// CLOUDWARDEN_E2E_CHANNEL=chrome usa o Chrome instalado (sem baixar navegador); no CI usa o Chromium do Playwright.
export default defineConfig({
	testDir: 'tests/e2e',
	globalSetup: './tests/e2e/global-setup.ts',
	fullyParallel: false,
	workers: 1,
	retries: process.env.CI ? 1 : 0,
	// No CI uma falha geral (ambiente fora do ar) não pode ocupar o runner por 40 minutos.
	maxFailures: process.env.CI ? 3 : 0,
	globalTimeout: process.env.CI ? 15 * 60_000 : 0,
	timeout: 60_000,
	expect: { timeout: 15_000 },
	reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
	use: {
		baseURL: process.env.CLOUDWARDEN_NC_URL ?? 'http://localhost:8180',
		channel: process.env.CLOUDWARDEN_E2E_CHANNEL || undefined,
		locale: 'pt-BR',
		storageState: 'tests/e2e/.auth.json',
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		permissions: ['clipboard-read', 'clipboard-write'],
	},
})
