// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cancelClipboardClear, clearClipboardNow, copySecret } from '../../src/clipboard'

describe('área de transferência', () => {
	let content: string
	let writes: string[]
	const listeners = new Map<string, () => void>()

	beforeEach(() => {
		vi.useFakeTimers()
		content = ''; writes = []
		listeners.clear()
		vi.stubGlobal('document', { addEventListener: (n: string, f: () => void) => listeners.set(n, f) })
		setPermission('granted')
	})
	afterEach(() => { cancelClipboardClear(); vi.useRealTimers(); vi.unstubAllGlobals() })

	const setPermission = (p: 'granted' | 'prompt' | 'denied' | 'unsupported') => {
		vi.stubGlobal('navigator', {
			clipboard: { writeText: async (t: string) => { writes.push(t); content = t }, readText: async () => content },
			permissions: { query: async () => { if (p === 'unsupported') throw new TypeError('clipboard-read inválido'); return { state: p } } },
		})
	}

	it('limpa depois de 30 s quando o conteúdo ainda é o segredo', async () => {
		await copySecret('segredo')
		await vi.advanceTimersByTimeAsync(29_999)
		expect(content).toBe('segredo')
		await vi.advanceTimersByTimeAsync(1)
		expect(content).toBe('')
	})

	it('NÃO apaga o que o usuário copiou depois (leitura permitida)', async () => {
		await copySecret('segredo')
		content = 'outra coisa que o usuário copiou fora do app'
		await vi.advanceTimersByTimeAsync(30_000)
		expect(content).toBe('outra coisa que o usuário copiou fora do app')
		expect(writes).toEqual(['segredo'])
	})

	it.each(['prompt', 'denied', 'unsupported'] as const)('sem como ler (%s): limpa mesmo assim, para não deixar a senha lá', async (p) => {
		setPermission(p)
		await copySecret('segredo')
		await vi.advanceTimersByTimeAsync(30_000)
		expect(content).toBe('')
	})

	it('copiar de novo reinicia a contagem: o timer da primeira cópia não apaga a segunda', async () => {
		await copySecret('A')
		await vi.advanceTimersByTimeAsync(20_000)
		await copySecret('B')
		await vi.advanceTimersByTimeAsync(10_000) // 30 s desde A, só 10 s desde B
		expect(content).toBe('B')
		await vi.advanceTimersByTimeAsync(20_000) // 30 s desde B
		expect(content).toBe('')
	})

	it('o usuário copiar ou recortar outra coisa na página cancela a limpeza', async () => {
		await copySecret('segredo')
		listeners.get('copy')!()
		content = 'copiado pelo usuário'
		await vi.advanceTimersByTimeAsync(60_000)
		expect(content).toBe('copiado pelo usuário')
	})

	it('bloquear limpa agora o que ainda for o segredo, e deixa o resto', async () => {
		await copySecret('segredo')
		await clearClipboardNow()
		expect(content).toBe('')
		await copySecret('segredo2')
		content = 'alheio'
		await clearClipboardNow()
		expect(content).toBe('alheio')
	})

	it('clearClipboardNow sem nada pendente não mexe na área de transferência', async () => {
		content = 'qualquer'
		await clearClipboardNow()
		expect(content).toBe('qualquer')
	})

	it('falha ao copiar lança e não agenda limpeza', async () => {
		vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('negado') } } })
		await expect(copySecret('x')).rejects.toThrow('negado')
		await vi.advanceTimersByTimeAsync(60_000)
		expect(writes).toEqual([])
	})

	it('bloquear com a cópia ainda em andamento não deixa o segredo na área de transferência', async () => {
		const copying = copySecret('segredo')
		await clearClipboardNow()
		await copying
		expect(content).toBe('')
	})

	it('uma cópia antiga que termina depois do bloqueio não cancela a limpeza da mais nova', async () => {
		let release!: () => void
		const gate = new Promise<void>((resolve) => { release = resolve })
		vi.stubGlobal('navigator', {
			clipboard: { writeText: async (t: string) => { if (t === 'antigo') await gate; else content = t }, readText: async () => content },
			permissions: { query: async () => ({ state: 'granted' }) },
		})
		const old = copySecret('antigo')
		await clearClipboardNow()
		await copySecret('novo')
		release()
		await old
		await vi.advanceTimersByTimeAsync(30_000)
		expect(content).toBe('')
	})
})
