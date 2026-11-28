// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Foco em correção (bugs, segurança), não em estilo: o código usa linhas curtas e densas de propósito.
import js from '@eslint/js'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default [
	{ ignores: ['js/**', 'css/**', 'build/**', 'vendor/**', 'coverage/**', 'node_modules/**', 'l10n/**'] },
	js.configs.recommended,
	...tseslint.configs.recommended,
	...pluginVue.configs['flat/essential'],
	{
		files: ['**/*.vue'],
		languageOptions: { parserOptions: { parser: tseslint.parser } },
	},
	{
		languageOptions: { globals: { ...globals.browser, ...globals.node } },
		rules: {
			'no-console': 'error',
			'no-eval': 'error',
			'no-implied-eval': 'error',
			'vue/no-v-html': 'error',
			'@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
		},
	},
	{ files: ['scripts/**'], rules: { 'no-console': 'off' } },
]
