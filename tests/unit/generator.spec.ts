// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { WORDLIST } from '../../src/crypto/data/wordlist'
import { DEFAULT_PASSWORD_OPTIONS, DEFAULT_USERNAME_OPTIONS, generatePassphrase, generatePassword, generateUsername, passphraseEntropyBits, passwordEntropyBits, randomInt, type UsernameOptions } from '../../src/crypto/generator'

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
	it('respeita os mínimos de números e de símbolos', () => {
		for (let i = 0; i < 200; i++) {
			const p = generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 12, minDigits: 5, minSymbols: 4 })
			expect(p).toHaveLength(12)
			expect(p.match(/\d/g)!.length).toBeGreaterThanOrEqual(5)
			expect(p.match(/[^a-zA-Z0-9]/g)!.length).toBeGreaterThanOrEqual(4)
		}
	})
	it('a força estimada cai quando os mínimos restringem a senha', () => {
		const o = { ...DEFAULT_PASSWORD_OPTIONS, length: 20 }
		// 9 números e 9 símbolos deixam exatamente uma maiúscula e uma minúscula.
		expect(passwordEntropyBits({ ...o, minDigits: 9, minSymbols: 9 })).toBeLessThan(105)
		expect(passwordEntropyBits(o)).toBeGreaterThan(120)
		expect(passwordEntropyBits({ ...o, length: 128 })).toBeGreaterThan(800)
	})
	it('recusa mínimos inválidos e ignora o mínimo de um tipo desligado', () => {
		expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, minDigits: 0 })).toThrow(/Minimum numbers/)
		expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, minDigits: 8.5 })).toThrow(/Minimum numbers/)
		expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, minSymbols: 10 })).toThrow(/Minimum special/)
		expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 8, minDigits: 5, minSymbols: 5 })).toThrow(/too short/)
		expect(generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, digits: false, minDigits: 99 })).not.toMatch(/\d/)
	})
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

describe('generateUsername', () => {
	const gen = (o: Partial<UsernameOptions>, rng?: (max: number) => number) => generateUsername({ ...DEFAULT_USERNAME_OPTIONS, ...o }, rng)
	const zero = () => 0

	it('subendereço: base+aleatório@domínio', () => {
		expect(gen({ baseEmail: 'ana.silva@exemplo.com' })).toMatch(/^ana\.silva\+[a-z0-9]{8}@exemplo\.com$/)
		expect(gen({ baseEmail: 'ana@exemplo.com', length: 12 })).toMatch(/^ana\+[a-z0-9]{12}@exemplo\.com$/)
	})
	it('subendereço: substitui a etiqueta que já existia', () => {
		expect(gen({ baseEmail: 'ana+loja@exemplo.com', length: 4 }, zero)).toBe('ana+aaaa@exemplo.com')
	})
	it('catch-all: aleatório@domínio informado', () => {
		expect(gen({ kind: 'catchall', domain: 'meudominio.com.br' })).toMatch(/^[a-z0-9]{8}@meudominio\.com\.br$/)
		expect(gen({ kind: 'catchall', domain: 'correio.avião.example', length: 4 }, zero)).toBe('aaaa@correio.avião.example')
	})
	it('usuário aleatório: duas palavras e um número, com separador e maiúsculas', () => {
		expect(gen({ kind: 'words' }, zero)).toBe(`${WORDLIST[0]}-${WORDLIST[0]}00`)
		expect(gen({ kind: 'words', separator: '.', capitalize: true })).toMatch(/^[A-Z][a-z-]*\.[A-Z][a-z-]*\d{2}$/)
		expect(gen({ kind: 'words', separator: '' }, zero)).toBe(`${WORDLIST[0]}${WORDLIST[0]}00`)
	})
	it('rng determinístico produz sempre a mesma saída', () => {
		const seq = () => { let i = 0; return (max: number) => i++ % max }
		expect(gen({ baseEmail: 'a@b.co', length: 4 }, seq())).toBe('a+abcd@b.co')
		expect(gen({ kind: 'words' }, seq())).toBe(`${WORDLIST[0]}-${WORDLIST[1]}02`)
	})
	it.each(['', 'ana', 'ana@', '@exemplo.com', 'ana@exemplo', 'a@b@exemplo.com', 'a na@exemplo.com', 'ana@exem plo.com', ' ana@exemplo.com', 'ana@exemplo.com\n', 'ana\u0000@exemplo.com', 'ana..s@exemplo.com', '+x@exemplo.com', 'ana@-exemplo.com', 'ana@exemplo..com', 'ana@127.0.0.1'])('recusa o e-mail-base %j', (baseEmail) => {
		expect(() => gen({ baseEmail })).toThrow(/valid base email/)
	})
	it.each(['', 'exemplo', '@exemplo.com', 'a@exemplo.com', 'exemplo .com', 'exemplo.com ', 'exemplo.com\t', '.exemplo.com', 'exemplo.com.', 'https://exemplo.com'])('recusa o domínio %j', (domain) => {
		expect(() => gen({ kind: 'catchall', domain })).toThrow(/valid domain/)
	})
	it('recusa tamanho fora do intervalo', () => {
		for (const length of [0, 3, 33, NaN]) expect(() => gen({ baseEmail: 'a@b.co', length })).toThrow(RangeError)
	})
	it('recusa separador com espaço, controle ou @', () => {
		for (const separator of [' ', '\n', '@', '\u200b']) expect(() => gen({ kind: 'words', separator })).toThrow(/separator/)
	})
	it('respeita os limites de e-mail (64 na parte local, 254 no total)', () => {
		expect(() => gen({ baseEmail: `${'a'.repeat(60)}@exemplo.com` })).toThrow(/too long/)
		expect(gen({ baseEmail: `${'a'.repeat(55)}@exemplo.com` }).split('@')[0]).toHaveLength(64)
		const domain = `${Array(4).fill('d'.repeat(60)).join('.')}.com` // 247 caracteres
		expect(gen({ kind: 'catchall', domain, length: 6 })).toHaveLength(254)
		expect(() => gen({ kind: 'catchall', domain, length: 7 })).toThrow(/too long/)
	})
	it('aplica os limites de tamanho à forma ASCII (punycode) do domínio', () => {
		// 60 letras acentuadas viram um rótulo de mais de 63 octetos; um rótulo não começa por acento combinante.
		for (const domain of [`${'é'.repeat(60)}.com`, '\u0301a.com']) expect(() => gen({ kind: 'catchall', domain })).toThrow(/valid domain/)
		const domain = `${Array(6).fill('é'.repeat(40)).join('.')}.com` // 249 caracteres, mas 285 em punycode
		expect(() => gen({ kind: 'catchall', domain })).toThrow(/too long/)
	})
	it('recusa rótulo que a normalização esvazia e mede o limite também antes do punycode', () => {
		for (const domain of ['\u3164.exemplo.com', '\u3164-nome.exemplo.com']) expect(() => gen({ kind: 'catchall', domain })).toThrow(/valid domain/)
		const decomposed = `${Array(5).fill('e\u0301'.repeat(30)).join('.')}.com` // 308 unidades; em punycode cabe
		expect(() => gen({ kind: 'catchall', domain: decomposed })).toThrow(/too long/)
	})
	it('recusa o e-mail-base cuja parte local passa de 64 ou o total passa de 254', () => {
		expect(() => gen({ baseEmail: `ana+${'x'.repeat(61)}@exemplo.com` })).toThrow(/valid base email/)
		expect(() => gen({ baseEmail: `ana+${'x'.repeat(50)}@${Array(4).fill('d'.repeat(55)).join('.')}.com` })).toThrow(/valid base email/)
		// Cabe em Unicode, mas não em punycode.
		expect(() => gen({ baseEmail: `ana+x@${Array(6).fill('é'.repeat(40)).join('.')}.com` })).toThrow(/valid base email/)
	})
	it('o usuário aleatório não traz hífen além do separador', () => {
		let i = 0
		const all = new Set(Array.from({ length: WORDLIST.length }, () => gen({ kind: 'words', separator: '.' }, (max) => i++ % max).split('.')[0]))
		for (const w of all) expect(w).not.toContain('-')
	})
	it('distribuição básica: todos os 36 caracteres aparecem sem concentração', () => {
		const counts = new Map<string, number>()
		for (let i = 0; i < 1000; i++) for (const c of gen({ kind: 'catchall', domain: 'a.co', length: 32 }).split('@')[0]) counts.set(c, (counts.get(c) ?? 0) + 1)
		expect(counts.size).toBe(36)
		for (const n of counts.values()) expect(Math.abs(n - 32000 / 36)).toBeLessThan(32000 / 36 * 0.2)
	})
})
