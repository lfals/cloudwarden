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
	/** Mínimos de números e de símbolos, quando o tipo está ligado (1 se omitido). */
	minDigits?: number
	minSymbols?: number
}

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = { length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false, minDigits: 1, minSymbols: 1 }
export const PASSWORD_LENGTH = { min: 8, max: 128 }
export const PASSWORD_MINIMUM = { min: 1, max: 9 }
export const validMinimum = (n: number): boolean => Number.isInteger(n) && n >= PASSWORD_MINIMUM.min && n <= PASSWORD_MINIMUM.max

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

function pool(o: PasswordOptions): { chars: string; min: number }[] {
	const sets = (['lower', 'upper', 'digits', 'symbols'] as const).filter((k) => o[k]).map((k) => ({
		chars: o.avoidAmbiguous ? SETS[k].replace(AMBIGUOUS, '') : SETS[k],
		min: (k === 'digits' ? o.minDigits : k === 'symbols' ? o.minSymbols : 1) ?? 1,
	}))
	if (sets.length === 0) throw new Error(t('cloudwarden', 'Choose at least one character type'))
	return sets
}

/** Gera uma senha com pelo menos o mínimo pedido de cada tipo escolhido. */
export function generatePassword(o: PasswordOptions = DEFAULT_PASSWORD_OPTIONS, rng: Rng = randomInt): string {
	const length = Math.trunc(o.length)
	const sets = pool(o)
	if (!(length >= PASSWORD_LENGTH.min && length <= PASSWORD_LENGTH.max)) throw new RangeError(t('cloudwarden', 'Length must be between {min} and {max}', { min: PASSWORD_LENGTH.min, max: PASSWORD_LENGTH.max }))
	if (o.digits && !validMinimum(o.minDigits ?? 1)) throw new RangeError(t('cloudwarden', 'Minimum numbers must be a whole number between {min} and {max}', PASSWORD_MINIMUM))
	if (o.symbols && !validMinimum(o.minSymbols ?? 1)) throw new RangeError(t('cloudwarden', 'Minimum special characters must be a whole number between {min} and {max}', PASSWORD_MINIMUM))
	if (sets.reduce((sum, s) => sum + s.min, 0) > length) throw new RangeError(t('cloudwarden', 'The length is too short for the chosen minimums'))
	const all = sets.map((s) => s.chars).join('')
	const chars = sets.flatMap((s) => Array.from({ length: s.min }, () => s.chars[rng(s.chars.length)])) // garante os mínimos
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
	const length = Math.trunc(o.length)
	// count[n]: quantas senhas de n caracteres os tipos já somados formam respeitando os mínimos.
	let count = [1, ...Array<number>(length).fill(0)]
	for (const { chars, min } of pool(o)) {
		count = count.map((_, n) => {
			let total = 0
			for (let k = 0, choose = 1; k <= n; choose = choose * (n - k) / (k + 1), k++) {
				if (k >= min) total += choose * chars.length ** k * count[n - k]
			}
			return total
		})
	}
	return Math.round(Math.log2(count[length]))
}
export const passphraseEntropyBits = (words: number): number => Math.round(words * Math.log2(WORDLIST.length))

export type UsernameKind = 'subaddress' | 'catchall' | 'words'
export interface UsernameOptions {
	kind: UsernameKind
	/** E-mail-base do subendereço. */
	baseEmail: string
	/** Domínio com captura total (catch-all). */
	domain: string
	/** Tamanho da parte aleatória (subendereço e catch-all). */
	length: number
	/** Separador e capitalização valem só para o usuário aleatório. */
	separator: string
	capitalize: boolean
}
export const DEFAULT_USERNAME_OPTIONS: UsernameOptions = { kind: 'subaddress', baseEmail: '', domain: '', length: 8, separator: '-', capitalize: false }
export const USERNAME_RANDOM_LENGTH = { min: 4, max: 32 }

const RANDOM_CHARS = SETS.lower + SETS.digits
const MAX_EMAIL = 254
const MAX_LOCAL = 64
// Sem as palavras com hífen: o único separador no usuário é o escolhido.
const USERNAME_WORDS = WORDLIST.filter((w) => !w.includes('-'))
// Parte local sem aspas (RFC 5322, dot-atom): sem espaços, controles nem "@".
const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/
// Rótulo de domínio; aceita letras acentuadas (IDN), sem hífen nas pontas.
const LABEL = /^(?![-\p{M}])[\p{L}\p{M}\p{N}-]+(?<!-)$/u

/** Forma ASCII (punycode) do domínio, na qual valem os limites de tamanho; null se ele não for válido. */
function asciiDomain(domain: string): string | null {
	const labels = domain.split('.')
	if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || /^\d+$/.test(labels[labels.length - 1])) return null
	try {
		const ascii = new URL(`http://${domain}`).hostname
		// A normalização pode apagar caracteres (ex.: U+3164) e deixar o rótulo vazio ou com hífen na ponta.
		return ascii.split('.').every((l) => l.length <= 63 && LABEL.test(l)) ? ascii : null
	} catch {
		return null
	}
}

/** Monta o endereço e só o devolve se couber nos limites de um e-mail. */
function address(local: string, domain: string, ascii: string): string {
	const email = `${local}@${domain}`
	if (local.length > MAX_LOCAL || email.length > MAX_EMAIL || local.length + 1 + ascii.length > MAX_EMAIL) throw new RangeError(t('cloudwarden', 'The generated address would be too long. Shorten the random part or the base.'))
	return email
}

function randomPart(length: number, rng: Rng): string {
	const n = Math.trunc(length)
	if (!(n >= USERNAME_RANDOM_LENGTH.min && n <= USERNAME_RANDOM_LENGTH.max)) throw new RangeError(t('cloudwarden', 'Length must be between {min} and {max}', { min: USERNAME_RANDOM_LENGTH.min, max: USERNAME_RANDOM_LENGTH.max }))
	return Array.from({ length: n }, () => RANDOM_CHARS[rng(RANDOM_CHARS.length)]).join('')
}

/**
 * Gera um usuário ou e-mail: subendereço (`base+xxxx@dominio`), catch-all (`xxxx@dominio`)
 * ou duas palavras e um número. Lança, sem gerar nada, se a entrada for inválida.
 */
export function generateUsername(o: UsernameOptions, rng: Rng = randomInt): string {
	if (o.kind === 'subaddress') {
		const [local, domain, ...rest] = o.baseEmail.split('@')
		// Uma etiqueta já presente no e-mail-base é substituída, não acumulada.
		const base = local.split('+')[0]
		const ascii = domain ? asciiDomain(domain) : null
		if (rest.length || !ascii || Math.max(o.baseEmail.length, local.length + 1 + ascii.length) > MAX_EMAIL || local.length > MAX_LOCAL || !LOCAL.test(local) || !LOCAL.test(base)) throw new Error(t('cloudwarden', 'Enter a valid base email, like name@example.com'))
		return address(`${base}+${randomPart(o.length, rng)}`, domain!, ascii)
	}
	if (o.kind === 'catchall') {
		const ascii = asciiDomain(o.domain)
		if (!ascii) throw new Error(t('cloudwarden', 'Enter a valid domain, like example.com'))
		return address(randomPart(o.length, rng), o.domain, ascii)
	}
	const separator = o.separator.slice(0, 3)
	if (/[\s\p{C}@]/u.test(separator)) throw new Error(t('cloudwarden', 'The separator cannot contain spaces, control characters or @'))
	const words = [0, 1].map(() => {
		const w = USERNAME_WORDS[rng(USERNAME_WORDS.length)]
		return o.capitalize ? w[0].toUpperCase() + w.slice(1) : w
	})
	return words.join(separator) + String(rng(100)).padStart(2, '0')
}
