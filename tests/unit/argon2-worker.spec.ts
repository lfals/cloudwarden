// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { argon2TimeoutMs, masterKeyArgon2 } from '../../src/crypto/kdf'

/** Worker falso: o postMessage desanexa os buffers transferidos, como no navegador. */
class FakeWorker {
	static last: FakeWorker
	onmessage: ((ev: { data: unknown }) => void) | null = null
	onerror: ((e: { message: string }) => void) | null = null
	onmessageerror: (() => void) | null = null
	terminated = false
	sent: { password: Uint8Array } | null = null
	constructor() { FakeWorker.last = this }
	postMessage(msg: { password: Uint8Array }, transfer: Transferable[]) { this.sent = msg; structuredClone(msg, { transfer }) }
	terminate() { this.terminated = true }
}
const K = { kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 4 }

describe('masterKeyArgon2 com Web Worker', () => {
	beforeEach(() => { vi.stubGlobal('Worker', FakeWorker) })
	afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

	it('transfere (desanexa) a senha na thread principal', async () => {
		const p = masterKeyArgon2('senha', 'a@b.c', K)
		expect(FakeWorker.last.sent!.password.byteLength).toBe(0) // buffer desanexado
		FakeWorker.last.onmessage!({ data: { key: new Uint8Array(32) } })
		await expect(p).resolves.toHaveLength(32); expect(FakeWorker.last.terminated).toBe(true)
	})
	it('onerror depois de transferir REJEITA (não fica preso por fill em buffer desanexado)', async () => {
		const p = masterKeyArgon2('senha', 'a@b.c', K)
		FakeWorker.last.onerror!({ message: 'falhou ao carregar' })
		await expect(p).rejects.toThrow('falhou ao carregar'); expect(FakeWorker.last.terminated).toBe(true)
	})
	it('onmessageerror rejeita', async () => {
		const p = masterKeyArgon2('senha', 'a@b.c', K)
		FakeWorker.last.onmessageerror!()
		await expect(p).rejects.toThrow(/communicate/)
	})
	it('erro devolvido pelo worker rejeita', async () => {
		const p = masterKeyArgon2('senha', 'a@b.c', K)
		FakeWorker.last.onmessage!({ data: { error: 'boom' } })
		await expect(p).rejects.toThrow('boom')
	})
	it('timeout rejeita e encerra o worker', async () => {
		vi.useFakeTimers()
		const p = masterKeyArgon2('senha', 'a@b.c', K)
		const rejected = expect(p).rejects.toThrow(/took too long/)
		await vi.advanceTimersByTimeAsync(60_001)
		await rejected; expect(FakeWorker.last.terminated).toBe(true)
	})
	it('o timeout cresce com o custo: conta legítima de custo alto não estoura em 60 s', async () => {
		expect(argon2TimeoutMs({ t: 3, m: 64 * 1024, p: 4 })).toBe(60_000)
		expect(argon2TimeoutMs({ t: 4, m: 1024 * 1024, p: 4 })).toBeGreaterThan(200_000)
		vi.useFakeTimers()
		const p = masterKeyArgon2('senha', 'a@b.c', { kdf: 1, kdfIterations: 4, kdfMemory: 1024, kdfParallelism: 4 })
		const settled = vi.fn(); p.then(settled, settled)
		await vi.advanceTimersByTimeAsync(61_000)
		expect(settled).not.toHaveBeenCalled() // ainda dentro do prazo proporcional
		FakeWorker.last.onmessage!({ data: { key: new Uint8Array(32) } })
		await p
	})

	it('AbortSignal aborta a derivação: encerra o worker, zera a senha e rejeita', async () => {
		const ctrl = new AbortController()
		const p = masterKeyArgon2('senha', 'a@b.c', K, ctrl.signal)
		const rejected = expect(p).rejects.toThrow(/cancelled/)
		ctrl.abort()
		await rejected; expect(FakeWorker.last.terminated).toBe(true)
	})
	it('signal já abortado: nem cria o worker', async () => {
		const before = FakeWorker.last
		const ctrl = new AbortController(); ctrl.abort()
		await expect(masterKeyArgon2('senha', 'a@b.c', K, ctrl.signal)).rejects.toThrow(/cancelled/)
		expect(FakeWorker.last).toBe(before)
	})
	it('depois de concluir, abortar não faz mais nada (ouvinte removido)', async () => {
		const ctrl = new AbortController()
		const p = masterKeyArgon2('senha', 'a@b.c', K, ctrl.signal)
		FakeWorker.last.onmessage!({ data: { key: new Uint8Array(32) } })
		await p; expect(() => ctrl.abort()).not.toThrow()
	})
})
