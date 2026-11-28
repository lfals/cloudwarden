// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

import { sha256 } from '@noble/hashes/sha2.js'
import { t } from '@nextcloud/l10n'
import { argon2idKey, type Argon2Params } from './argon2'

const enc = new TextEncoder()
const subtle = () => globalThis.crypto.subtle
const bs = (b: Uint8Array): BufferSource => b as unknown as BufferSource

export const normalizeEmail = (email: string): string => email.trim().toLowerCase()

export const PBKDF2_MIN_ITERATIONS = 100_000

export async function pbkdf2Sha256(password: Uint8Array, salt: Uint8Array, iterations: number, length = 32): Promise<Uint8Array> {
	const key = await subtle().importKey('raw', bs(password), 'PBKDF2', false, ['deriveBits'])
	const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bs(salt), iterations }, key, length * 8)
	return new Uint8Array(bits)
}

/** Master key via PBKDF2-SHA256 (salt = e-mail normalizado). Recusa iterações abaixo do piso. */
export async function masterKeyPbkdf2(password: string, email: string, iterations: number): Promise<Uint8Array> {
	if (iterations < PBKDF2_MIN_ITERATIONS) throw new Error(t('cloudwarden', 'Parâmetros de KDF abaixo do piso de segurança'))
	return pbkdf2Sha256(enc.encode(password), enc.encode(normalizeEmail(email)), iterations)
}

/** Hash enviado ao servidor: PBKDF2(masterKey, salt = senha, 1 iteração), em base64. */
export async function masterPasswordHash(masterKey: Uint8Array, password: string): Promise<string> {
	const h = await pbkdf2Sha256(masterKey, enc.encode(password), 1)
	return btoa(String.fromCharCode(...h))
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
	const k = await subtle().importKey('raw', bs(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
	return new Uint8Array(await subtle().sign('HMAC', k, bs(data)))
}

/** HKDF-Expand (RFC 5869) sem Extract, como o Bitwarden usa. Não usar o HKDF do WebCrypto (D1). */
export async function hkdfExpand(prk: Uint8Array, info: string, length: number): Promise<Uint8Array> {
	const infoB = enc.encode(info)
	const out = new Uint8Array(length)
	let prev: Uint8Array = new Uint8Array(0)
	for (let i = 1, pos = 0; pos < length; i++) {
		const input = new Uint8Array(prev.length + infoB.length + 1)
		input.set(prev); input.set(infoB, prev.length); input[input.length - 1] = i
		prev = await hmac(prk, input)
		out.set(prev.subarray(0, Math.min(prev.length, length - pos)), pos)
		pos += prev.length
	}
	return out
}

/** Stretched master key: enc (32) ‖ mac (32). */
export async function stretchMasterKey(masterKey: Uint8Array): Promise<{ enc: Uint8Array; mac: Uint8Array }> {
	return { enc: await hkdfExpand(masterKey, 'enc', 32), mac: await hkdfExpand(masterKey, 'mac', 32) }
}

// ---------------------------------------------------------------------------
// Parâmetros de KDF vindos do servidor: piso (D4) e teto (D26) para não aceitar
// um KDF fraco nem travar o navegador com parâmetros abusivos.
export const KDF_LIMITS = {
	pbkdf2: { minIterations: PBKDF2_MIN_ITERATIONS, maxIterations: 10_000_000 },
	argon2: { minMemMiB: 16, maxMemMiB: 1024, minIterations: 2, maxIterations: 20, minParallelism: 1, maxParallelism: 16,
		/** Custo combinado (MiB × passes): impede 1 GiB × 20 passes, que esgota a memória em celulares. Padrão do Bitwarden: 64×3=192. */
		maxCost: 4096 },
} as const

export interface KdfParams { kdf: number; kdfIterations: number; kdfMemory?: number | null; kdfParallelism?: number | null }

export function validateKdf(k: KdfParams): void {
	// Só inteiros: frações e strings numéricas viriam de um servidor malformado ou hostil.
	const ints = [k.kdfIterations, ...(k.kdf === 1 ? [k.kdfMemory, k.kdfParallelism] : [])]
	if (!ints.every((n) => typeof n === 'number' && Number.isInteger(n))) throw new Error(t('cloudwarden', 'Parâmetros de KDF inválidos'))
	if (k.kdf === 0) {
		const l = KDF_LIMITS.pbkdf2
		if (!(k.kdfIterations >= l.minIterations && k.kdfIterations <= l.maxIterations)) throw new Error(t('cloudwarden', 'Parâmetros de KDF fora dos limites de segurança'))
	} else if (k.kdf === 1) {
		const l = KDF_LIMITS.argon2
		const m = k.kdfMemory ?? 0; const p = k.kdfParallelism ?? 0
		if (!(k.kdfIterations >= l.minIterations && k.kdfIterations <= l.maxIterations && m >= l.minMemMiB && m <= l.maxMemMiB && p >= l.minParallelism && p <= l.maxParallelism && m * k.kdfIterations <= l.maxCost)) {
			throw new Error(t('cloudwarden', 'Parâmetros de KDF fora dos limites de segurança'))
		}
	} else {
		throw new Error(t('cloudwarden', 'Tipo de KDF desconhecido'))
	}
}

/** Salt do Argon2id no Bitwarden: SHA-256 (32 bytes binários) do e-mail normalizado. */
export const argon2Salt = (email: string): Uint8Array => sha256(enc.encode(normalizeEmail(email)))

/** 60 s no mínimo; cresce com o custo (MiB × passes) para que contas legítimas de custo alto não estourem em celulares. */
export const argon2TimeoutMs = (p: Argon2Params): number => Math.max(60_000, 30_000 + (p.m / 1024) * p.t * 50)

/** Zera sem falhar: depois de transferido, o buffer está desanexado e `fill` lançaria TypeError. */
function wipe(b: Uint8Array): void {
	try { if (b.byteLength > 0) b.fill(0) } catch { /* já desanexado */ }
}

function runArgon2InWorker(password: Uint8Array, salt: Uint8Array, params: Argon2Params, signal?: AbortSignal): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		let w: Worker | undefined
		let timer: ReturnType<typeof setTimeout> | undefined
		const onAbort = () => fail(t('cloudwarden', 'Derivação cancelada'))
		const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
		function fail(msg: string) { cleanup(); try { w?.terminate() } catch { /* ignora */ } wipe(password); reject(new Error(msg)) }
		if (signal?.aborted) return fail(t('cloudwarden', 'Derivação cancelada')) // nem cria o worker
		signal?.addEventListener('abort', onAbort, { once: true })
		try {
			w = new Worker(new URL('./argon2.worker.ts', import.meta.url), { type: 'module' })
			timer = setTimeout(() => fail(t('cloudwarden', 'A derivação da chave demorou demais.')), argon2TimeoutMs(params))
			w.onmessage = (ev: MessageEvent<{ key?: Uint8Array; error?: string }>) => {
				cleanup(); w?.terminate()
				if (ev.data.key) resolve(ev.data.key)
				else reject(new Error(ev.data.error ?? t('cloudwarden', 'Falha no Argon2id')))
			}
			w.onerror = (e) => fail(e.message || t('cloudwarden', 'Falha no Argon2id'))
			w.onmessageerror = () => fail(t('cloudwarden', 'Falha ao comunicar com o worker'))
			// Transfere os buffers: a cópia da thread principal fica desanexada (zerada de fato) e o worker zera a dele.
			w.postMessage({ password, salt, params }, [password.buffer, salt.buffer])
		} catch (e) {
			fail(e instanceof Error ? e.message : t('cloudwarden', 'Falha ao iniciar o Argon2id'))
		}
	})
}

/** Master key via Argon2id. Usa Web Worker no navegador; fora dele (testes) roda direto. */
export async function masterKeyArgon2(password: string, email: string, k: KdfParams, signal?: AbortSignal): Promise<Uint8Array> {
	validateKdf(k)
	const params: Argon2Params = { t: k.kdfIterations, m: (k.kdfMemory as number) * 1024, p: k.kdfParallelism as number }
	const pw = enc.encode(password)
	const salt = argon2Salt(email)
	if (typeof Worker === 'undefined') {
		try { return argon2idKey(pw, salt, params) } finally { pw.fill(0) }
	}
	return runArgon2InWorker(pw, salt, params, signal) // buffers transferidos: o worker zera a senha antes de responder
}

/** Master key conforme o KDF da conta. */
export async function masterKey(password: string, email: string, k: KdfParams, signal?: AbortSignal): Promise<Uint8Array> {
	validateKdf(k)
	return k.kdf === 1 ? masterKeyArgon2(password, email, k, signal) : masterKeyPbkdf2(password, email, k.kdfIterations)
}
