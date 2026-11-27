// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

export const DEFAULT_IDLE_MS = 15 * 60_000
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/** Bloqueia após `ms` sem atividade do usuário. Devolve a função que para o monitoramento. */
export function startInactivityLock(onLock: () => void, ms: number = DEFAULT_IDLE_MS, target: Target = window): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined
	const arm = () => {
		if (timer !== undefined) clearTimeout(timer)
		timer = setTimeout(onLock, ms)
	}
	for (const e of ACTIVITY) target.addEventListener(e, arm, { passive: true })
	arm()
	return () => {
		if (timer !== undefined) clearTimeout(timer)
		for (const e of ACTIVITY) target.removeEventListener(e, arm)
	}
}
