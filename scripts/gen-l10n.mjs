// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Gera l10n/en.{js,json} e l10n/pt_BR.{js,json} a partir de scripts/l10n-en.json.
// O português é o idioma-fonte das strings; `npm run l10n:check` falha se faltar tradução.
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const en = JSON.parse(fs.readFileSync(path.join(root, 'scripts/l10n-en.json'), 'utf8'))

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
walk(path.join(root, 'src'))

const missing = [...keys].filter((k) => !(k in en.strings))
for (const [s] of plurals) if (!(s in en.plurals)) missing.push(s)
const stale = Object.keys(en.strings).filter((k) => !keys.has(k))
if (missing.length || stale.length) {
	for (const k of missing) console.error(`falta tradução: ${k}`)
	for (const k of stale) console.error(`tradução sem uso: ${k}`)
	process.exit(1)
}
if (process.argv.includes('--check')) process.exit(0)

function emit(lang, translations, pluralForm) {
	const json = JSON.stringify({ translations, pluralForm }, null, '\t') + '\n'
	fs.writeFileSync(path.join(root, `l10n/${lang}.json`), json)
	const js = `OC.L10N.register(\n\t"cloudwarden",\n\t${JSON.stringify(translations, null, '\t').replace(/\n/g, '\n\t')},\n\t${JSON.stringify(pluralForm)}\n);\n`
	fs.writeFileSync(path.join(root, `l10n/${lang}.js`), js)
}

const enT = { ...en.strings }
const ptT = Object.fromEntries([...keys].map((k) => [k, k]))
for (const [s, p] of plurals) {
	enT[`_${s}_::_${p}_`] = en.plurals[s]
	ptT[`_${s}_::_${p}_`] = [s, p]
}
emit('en', enT, 'nplurals=2; plural=(n != 1);')
// pt_BR: o plural do português usa o singular para 0 e 1.
emit('pt_BR', ptT, 'nplurals=2; plural=(n > 1);')
