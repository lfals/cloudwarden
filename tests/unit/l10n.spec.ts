// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const load = (lang: string) => JSON.parse(readFileSync(`l10n/${lang}.json`, 'utf8')) as { translations: Record<string, string | string[]>; pluralForm: string }
const placeholders = (s: string) => [...s.matchAll(/\{\w+\}|%n/g)].map((m) => m[0]).sort()

describe('l10n', () => {
	it('toda string usada em src/ tem tradução e não sobra tradução órfã', () => {
		expect(() => execFileSync('node', ['scripts/gen-l10n.mjs', '--check'], { stdio: 'pipe' })).not.toThrow()
	})

	it.each(['en', 'pt_BR'])('%s.json mantém os mesmos placeholders da string-fonte', (lang) => {
		for (const [source, translated] of Object.entries(load(lang).translations)) {
			const forms = Array.isArray(translated) ? translated : [translated]
			const src = source.startsWith('_') ? source.slice(1, -1).split('_::_') : [source]
			for (const form of forms) {
				expect(placeholders(form), `“${form}”`).toEqual(placeholders(src[0]))
			}
		}
	})

	it('en.js e pt_BR.js registram o app "cloudwarden" com a regra de plural', () => {
		for (const lang of ['en', 'pt_BR']) {
			const js = readFileSync(`l10n/${lang}.js`, 'utf8')
			expect(js).toContain('OC.L10N.register(')
			expect(js).toContain('"cloudwarden"')
			expect(js).toContain(JSON.stringify(load(lang).pluralForm))
		}
	})
})
