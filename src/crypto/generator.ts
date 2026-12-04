// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { WORDLIST } from './data/wordlist'
import { t } from '@nextcloud/l10n'

export interface PasswordOptions {
	length: number
	lower: boolean
	upper: boolean
	digits: boolean
	symbols: boolean
	/** Evita caracteres confundíveis (O/0, l/1/I). */
	avoidAmbiguous: boolean
}

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = { length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false }
export const PASSWORD_LENGTH = { min: 8, max: 128 }

const SETS = {
	lower: 'abcdefghijklmnopqrstuvwxyz',
	upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
	digits: '0123456789',
	symbols: '!@#$%^&*()-_=+[]{};:,.?',
}
const AMBIGUOUS = /[O0lI1|]/g

type Rng = (maxExclusive: number) => number

/** Inteiro uniforme em [0, max) por amostragem com rejeição (sem viés de módulo). */
export function randomInt(max: number, source: (a: Uint32Array<ArrayBuffer>) => Uint32Array<ArrayBuffer> = (a) => crypto.getRandomValues(a)): number {
	if (!Number.isInteger(max) || max <= 0 || max > 2 ** 32) throw new RangeError('invalid max')
	const limit = Math.floor(2 ** 32 / max) * max
	const buf = new Uint32Array(1)
	for (;;) {
		source(buf)
		if (buf[0] < limit) return buf[0] % max
	}
}

function pool(o: PasswordOptions): string[] {
	const sets = (['lower', 'upper', 'digits', 'symbols'] as const).filter((k) => o[k]).map((k) => (o.avoidAmbiguous ? SETS[k].replace(AMBIGUOUS, '') : SETS[k]))
	if (sets.length === 0) throw new Error(t('cloudwarden', 'Choose at least one character type'))
	return sets
}

/** Gera uma senha com pelo menos um caractere de cada tipo escolhido. */
export function generatePassword(o: PasswordOptions = DEFAULT_PASSWORD_OPTIONS, rng: Rng = randomInt): string {
	const length = Math.trunc(o.length)
	const sets = pool(o)
	if (!(length >= Math.max(PASSWORD_LENGTH.min, sets.length) && length <= PASSWORD_LENGTH.max)) throw new RangeError(t('cloudwarden', 'Length must be between {min} and {max}', { min: PASSWORD_LENGTH.min, max: PASSWORD_LENGTH.max }))
	const all = sets.join('')
	const chars = sets.map((s) => s[rng(s.length)]) // garante um de cada tipo
	while (chars.length < length) chars.push(all[rng(all.length)])
	for (let i = chars.length - 1; i > 0; i--) { // embaralha (Fisher–Yates)
		const j = rng(i + 1);
		[chars[i], chars[j]] = [chars[j], chars[i]]
	}
	return chars.join('')
}

export interface PassphraseOptions { words: number; separator: string; capitalize: boolean; includeNumber: boolean }
export const DEFAULT_PASSPHRASE_OPTIONS: PassphraseOptions = { words: 7, separator: '-', capitalize: false, includeNumber: false }
export const PASSPHRASE_WORDS = { min: 3, max: 20 }

export function generatePassphrase(o: PassphraseOptions = DEFAULT_PASSPHRASE_OPTIONS, rng: Rng = randomInt): string {
	const n = Math.trunc(o.words)
	if (!(n >= PASSPHRASE_WORDS.min && n <= PASSPHRASE_WORDS.max)) throw new RangeError(t('cloudwarden', 'Use between {min} and {max} words', { min: PASSPHRASE_WORDS.min, max: PASSPHRASE_WORDS.max }))
	const words = Array.from({ length: n }, () => {
		const w = WORDLIST[rng(WORDLIST.length)]
		return o.capitalize ? w[0].toUpperCase() + w.slice(1) : w
	})
	if (o.includeNumber) { const i = rng(n); words[i] += String(rng(10)) }
	return words.join(o.separator.slice(0, 3))
}

/** Entropia aproximada em bits (para mostrar a força ao usuário). */
export function passwordEntropyBits(o: PasswordOptions): number {
	const size = pool(o).join('').length
	return Math.round(o.length * Math.log2(size))
}
export const passphraseEntropyBits = (words: number): number => Math.round(words * Math.log2(WORDLIST.length))
