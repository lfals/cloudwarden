// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Generates l10n/en.{js,json} and l10n/pt_BR.{js,json} from scripts/l10n-pt_BR.json.
// English is the source language of the strings; `npm run l10n:check` fails if a translation is missing or unused.
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const pt = JSON.parse(fs.readFileSync(path.join(root, 'scripts/l10n-pt_BR.json'), 'utf8'))

// Extrai as chaves usadas no código (t e n, com o app 'cloudwarden').
const keys = new Set()
const plurals = new Map()
function walk(dir) {
	for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, f.name)
		if (f.isDirectory()) walk(p)
		else if (/\.(vue|ts)$/.test(f.name)) {
			const src = fs.readFileSync(p, 'utf8')
			for (const m of src.matchAll(/\bt\(\s*'cloudwarden'\s*,\s*('(?:[^'\\]|\\.)*')/g)) keys.add(JSON.parse(`"${m[1].slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"`))
			for (const m of src.matchAll(/\bn\(\s*'cloudwarden'\s*,\s*('(?:[^'\\]|\\.)*')\s*,\s*('(?:[^'\\]|\\.)*')/g)) {
				plurals.set(JSON.parse(`"${m[1].slice(1, -1)}"`), JSON.parse(`"${m[2].slice(1, -1)}"`))
			}
		}
	}
}
// PHP: $l->t('...') in lib/ and templates/.
function walkPhp(dir) {
	for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, f.name)
		if (f.isDirectory()) walkPhp(p)
		else if (f.name.endsWith('.php')) {
			const src = fs.readFileSync(p, 'utf8')
			for (const m of src.matchAll(/->t\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"))
		}
	}
}
walk(path.join(root, 'src'))
walkPhp(path.join(root, 'lib'))
walkPhp(path.join(root, 'templates'))

const missing = [...keys].filter((k) => !(k in pt.strings))
for (const [s] of plurals) if (!(s in pt.plurals)) missing.push(s)
const stale = Object.keys(pt.strings).filter((k) => !keys.has(k))
for (const s of Object.keys(pt.plurals)) if (!plurals.has(s)) stale.push(s)
if (missing.length || stale.length) {
	for (const k of missing) console.error(`missing translation: ${k}`)
	for (const k of stale) console.error(`unused translation: ${k}`)
	process.exit(1)
}
if (process.argv.includes('--check')) process.exit(0)

function emit(lang, translations, pluralForm) {
	const json = JSON.stringify({ translations, pluralForm }, null, '\t') + '\n'
	fs.writeFileSync(path.join(root, `l10n/${lang}.json`), json)
	const js = `OC.L10N.register(\n\t"cloudwarden",\n\t${JSON.stringify(translations, null, '\t').replace(/\n/g, '\n\t')},\n\t${JSON.stringify(pluralForm)}\n);\n`
	fs.writeFileSync(path.join(root, `l10n/${lang}.js`), js)
}

// en is the source language: the key is the text itself, so the catalog stays empty.
const enT = {}
const ptT = { ...pt.strings }
for (const [s, p] of plurals) {
	enT[`_${s}_::_${p}_`] = [s, p]
	ptT[`_${s}_::_${p}_`] = pt.plurals[s]
}
emit('en', enT, 'nplurals=2; plural=(n != 1);')
// pt_BR: Portuguese plural uses the singular for 0 and 1.
emit('pt_BR', ptT, 'nplurals=2; plural=(n > 1);')
