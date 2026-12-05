// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { WORDLIST } from '../../src/crypto/data/wordlist'
import { DEFAULT_PASSWORD_OPTIONS, generatePassphrase, generatePassword, passphraseEntropyBits, passwordEntropyBits, randomInt } from '../../src/crypto/generator'

describe('randomInt', () => {
	it('fica em [0, max) e cobre todos os valores', () => {
		const seen = new Set<number>()
		for (let i = 0; i < 2000; i++) { const v = randomInt(6); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(6); seen.add(v) }
		expect(seen.size).toBe(6)
	})
	it('rejeita amostras do viés de módulo (rejeição)', () => {
		// max=3 → limite = 4294967295 (múltiplo de 3). 4294967295 deve ser descartado; o próximo valor (7) é usado.
		const vals = [4294967295, 7]; let i = 0
		expect(randomInt(3, (a) => { a[0] = vals[i++]; return a })).toBe(1) // 7 % 3
		expect(i).toBe(2)
	})
	it('valida o argumento', () => {
		for (const bad of [0, -1, 1.5, NaN, 2 ** 33]) expect(() => randomInt(bad)).toThrow(RangeError)
	})
	it('distribuição aproximadamente uniforme', () => {
		const counts = new Array(10).fill(0); const N = 20000
		for (let i = 0; i < N; i++) counts[randomInt(10)]++
		for (const c of counts) expect(Math.abs(c - N / 10)).toBeLessThan(N / 10 * 0.15)
	})
})

describe('generatePassword', () => {
	it('respeita o tamanho e contém um de cada tipo escolhido', () => {
		for (let i = 0; i < 200; i++) {
			const p = generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 12 })
			expect(p).toHaveLength(12)
			expect(p).toMatch(/[a-z]/); expect(p).toMatch(/[A-Z]/); expect(p).toMatch(/\d/); expect(p).toMatch(/[^A-Za-z0-9]/)
		}
	})
	it('só usa os tipos pedidos', () => {
		expect(generatePassword({ length: 30, lower: false, upper: false, digits: true, symbols: false, avoidAmbiguous: false })).toMatch(/^\d{30}$/)
		expect(generatePassword({ length: 30, lower: true, upper: false, digits: false, symbols: false, avoidAmbiguous: false })).toMatch(/^[a-z]{30}$/)
	})
	it('evita caracteres ambíguos quando pedido', () => {
		for (let i = 0; i < 200; i++) expect(generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 40, avoidAmbiguous: true })).not.toMatch(/[O0lI1|]/)
	})
	it('recusa configuração inválida', () => {
		expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, lower: false, upper: false, digits: false, symbols: false })).toThrow(/at least one/)
		expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 4 })).toThrow(RangeError)
		expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 500 })).toThrow(RangeError)
	})
	it('duas senhas seguidas diferem', () => {
		expect(generatePassword()).not.toBe(generatePassword())
	})
	it('entropia = tamanho × log2(alfabeto)', () => {
		expect(passwordEntropyBits({ length: 10, lower: false, upper: false, digits: true, symbols: false, avoidAmbiguous: false })).toBe(33)
	})
})

describe('generatePassphrase', () => {
	it('usa a lista EFF curta (1296 palavras únicas)', () => {
		expect(WORDLIST).toHaveLength(1296); expect(new Set(WORDLIST).size).toBe(1296)
		expect(WORDLIST.every((w) => /^[a-z-]+$/.test(w))).toBe(true)
	})
	it('número de palavras, separador, maiúsculas e número', () => {
		const p = generatePassphrase({ words: 4, separator: '.', capitalize: true, includeNumber: true })
		const parts = p.split('.')
		expect(parts).toHaveLength(4)
		for (const w of parts) expect(w).toMatch(/^[A-Z]/)
		expect(p.match(/\d/g)).toHaveLength(1)
	})
	it('todas as palavras vêm da lista', () => {
		const set = new Set(WORDLIST)
		for (const w of generatePassphrase({ words: 8, separator: ' ', capitalize: false, includeNumber: false }).split(' ')) expect(set.has(w)).toBe(true)
	})
	it('recusa quantidade fora do intervalo', () => {
		expect(() => generatePassphrase({ words: 2, separator: '-', capitalize: false, includeNumber: false })).toThrow(RangeError)
		expect(() => generatePassphrase({ words: 99, separator: '-', capitalize: false, includeNumber: false })).toThrow(RangeError)
	})
	it('entropia ≈ 10,34 bits por palavra', () => { expect(passphraseEntropyBits(5)).toBe(52) })
})
