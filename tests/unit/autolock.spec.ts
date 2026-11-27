// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startInactivityLock } from '../../src/stores/autolock'

describe('startInactivityLock', () => {
	beforeEach(() => { vi.useFakeTimers() })
	afterEach(() => { vi.useRealTimers() })

	it('bloqueia depois do tempo sem atividade', () => {
		const lock = vi.fn(); const t = new EventTarget()
		startInactivityLock(lock, 1000, t)
		vi.advanceTimersByTime(999); expect(lock).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1); expect(lock).toHaveBeenCalledTimes(1)
	})
	it('atividade reinicia o relógio', () => {
		const lock = vi.fn(); const t = new EventTarget()
		startInactivityLock(lock, 1000, t)
		vi.advanceTimersByTime(900); t.dispatchEvent(new Event('keydown'))
		vi.advanceTimersByTime(900); expect(lock).not.toHaveBeenCalled()
		vi.advanceTimersByTime(100); expect(lock).toHaveBeenCalledTimes(1)
	})
	it('parar cancela o bloqueio e remove os ouvintes', () => {
		const lock = vi.fn(); const t = new EventTarget()
		const stop = startInactivityLock(lock, 1000, t)
		stop(); vi.advanceTimersByTime(5000); expect(lock).not.toHaveBeenCalled()
		t.dispatchEvent(new Event('pointerdown')); vi.advanceTimersByTime(5000); expect(lock).not.toHaveBeenCalled()
	})
})
