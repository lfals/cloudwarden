// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

export const DEFAULT_IDLE_MS = 15 * 60_000
const CHECK_EVERY_MS = 15_000
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/**
 * Bloqueia após `ms` sem atividade. Usa um prazo absoluto (Date.now) conferido por um
 * intervalo curto e ao voltar o foco/visibilidade: assim a suspensão do sistema ou o
 * throttling de abas em segundo plano não estendem o tempo desbloqueado.
 */
export function startInactivityLock(onLock: () => void, ms: number = DEFAULT_IDLE_MS, target: Target = window, doc: Target = document): () => void {
	let deadline = Date.now() + ms
	let done = false
	const touch = () => {
		// Atividade depois do prazo vencido não o renova: bloqueia.
		if (Date.now() >= deadline) check()
		else deadline = Date.now() + ms
	}
	const check = () => {
		if (!done && Date.now() >= deadline) {
			done = true
			stop()
			onLock()
		}
	}
	const interval = setInterval(check, Math.min(CHECK_EVERY_MS, ms))
	// capture: componentes que chamam stopPropagation() não escondem a atividade do usuário.
	for (const e of ACTIVITY) target.addEventListener(e, touch, { capture: true, passive: true })
	doc.addEventListener('visibilitychange', check)
	target.addEventListener('focus', check)
	target.addEventListener('pageshow', check)

	function stop() {
		clearInterval(interval)
		for (const e of ACTIVITY) target.removeEventListener(e, touch, { capture: true })
		doc.removeEventListener('visibilitychange', check)
		target.removeEventListener('focus', check)
		target.removeEventListener('pageshow', check)
	}
	return () => { done = true; stop() }
}
