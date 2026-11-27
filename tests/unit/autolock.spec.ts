// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startInactivityLock } from '../../src/stores/autolock'

describe('startInactivityLock', () => {
	beforeEach(() => { vi.useFakeTimers() })
	afterEach(() => { vi.useRealTimers() })
	const make = (ms = 1000) => {
		const lock = vi.fn(); const t = new EventTarget(); const d = new EventTarget()
		const stop = startInactivityLock(lock, ms, t, d)
		return { lock, t, d, stop }
	}

	it('bloqueia depois do tempo sem atividade', () => {
		const { lock } = make()
		vi.advanceTimersByTime(900); expect(lock).not.toHaveBeenCalled()
		vi.advanceTimersByTime(200); expect(lock).toHaveBeenCalledTimes(1)
	})
	it('atividade reinicia o prazo', () => {
		const { lock, t } = make()
		vi.advanceTimersByTime(900); t.dispatchEvent(new Event('keydown'))
		vi.advanceTimersByTime(900); expect(lock).not.toHaveBeenCalled()
		vi.advanceTimersByTime(200); expect(lock).toHaveBeenCalledTimes(1)
	})
	it('bloqueia ao voltar do sleep mesmo sem os timers terem disparado', () => {
		const { lock, d } = make(60_000)
		// relógio salta 2 h (suspensão) sem rodar timers
		vi.setSystemTime(Date.now() + 2 * 3600_000)
		d.dispatchEvent(new Event('visibilitychange'))
		expect(lock).toHaveBeenCalledTimes(1)
	})
	it('atividade depois do prazo vencido bloqueia em vez de renovar', () => {
		const { lock, t } = make(60_000)
		vi.setSystemTime(Date.now() + 2 * 3600_000) // suspensão sem timers nem visibilitychange
		t.dispatchEvent(new Event('pointerdown'))
		expect(lock).toHaveBeenCalledTimes(1)
	})
	it('só bloqueia uma vez', () => {
		const { lock } = make()
		vi.advanceTimersByTime(5000); expect(lock).toHaveBeenCalledTimes(1)
	})
	it('parar cancela o bloqueio e remove os ouvintes', () => {
		const { lock, t, stop } = make()
		stop(); vi.advanceTimersByTime(5000); expect(lock).not.toHaveBeenCalled()
		t.dispatchEvent(new Event('pointerdown')); vi.advanceTimersByTime(5000); expect(lock).not.toHaveBeenCalled()
	})
})
