// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

// "Lembrar e-mail neste dispositivo": guarda só o e-mail do último login bem-sucedido (nunca senha nem token), numa
// chave por usuário do Nextcloud para que um navegador compartilhado não misture os valores. O e-mail não é segredo.
// Mesmo padrão de rememberDevice.ts: qualquer falha do armazenamento (bloqueado, cheio, indisponível) é ignorada.
import { getCurrentUser } from '@nextcloud/auth'

const PREFIX = 'cloudwarden.lastEmail.'

/** Chave do usuário atual do Nextcloud, ou null se não houver UID (sem UID não há isolamento: não guarda nada). */
function key(): string | null {
	try {
		const uid = getCurrentUser()?.uid
		return uid ? PREFIX + uid : null
	} catch {
		return null
	}
}

export function getRememberedEmail(): string | null {
	try {
		const k = key()
		return k ? localStorage.getItem(k)?.trim() || null : null
	} catch {
		return null
	}
}

export function setRememberedEmail(email: string): void {
	try {
		const k = key()
		const v = email.trim()
		if (k && v) localStorage.setItem(k, v)
	} catch { /* armazenamento indisponível: o app só não lembra o e-mail */ }
}

export function clearRememberedEmail(): void {
	try {
		const k = key()
		if (k) localStorage.removeItem(k)
	} catch { /* ignora */ }
}

/**
 * Prioridade do e-mail inicial da tela de desbloqueio: lembrado neste dispositivo > e-mail do Nextcloud (initial
 * state da issue 28) > vazio.
 */
export function pickInitialEmail(remembered: string | null, nextcloudEmail: string | null | undefined): string {
	return remembered?.trim() || nextcloudEmail?.trim() || ''
}
