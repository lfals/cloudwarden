// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Tempo até limpar a área de transferência depois de copiar um segredo. */
export const CLIPBOARD_CLEAR_MS = 30_000

// Um único segredo pendente de limpeza e um único timer: copiar de novo reinicia a contagem,
// em vez de deixar o timer da cópia anterior apagar a nova antes da hora.
let pending: { text: string; timer: ReturnType<typeof setTimeout> } | null = null
let listeningOn: object | null = null
let locks = 0 // sobe a cada limpeza imediata: uma cópia ainda em andamento não pode sobreviver a ela

/**
 * Lê a área de transferência só se o navegador já concedeu a permissão (sem abrir pedido de permissão).
 * Devolve null quando não dá para saber o conteúdo.
 */
async function readIfAllowed(): Promise<string | null> {
	try {
		const status = await navigator.permissions?.query({ name: 'clipboard-read' as PermissionName })
		if (status?.state !== 'granted') return null
		return await navigator.clipboard.readText()
	} catch {
		return null
	}
}

/**
 * Esvazia a área de transferência, mas não apaga o que o usuário copiou depois de nós:
 * - se a leitura é permitida e o conteúdo mudou, não mexe;
 * - se não dá para ler (sem permissão ou navegador sem suporte), limpa mesmo assim: preferimos
 *   apagar um conteúdo alheio a deixar uma senha na área de transferência.
 */
async function clearIfStillOurs(text: string): Promise<void> {
	const current = await readIfAllowed()
	if (current !== null && current !== text) return
	try {
		await navigator.clipboard.writeText('')
	} catch { /* sem foco ou sem permissão: best-effort */ }
}

/** O usuário copiou ou recortou outra coisa dentro da página: o que estava pendente deixou de estar lá. */
function onOtherCopy(): void {
	cancelClipboardClear()
}

function listen(): void {
	if (typeof document === 'undefined' || listeningOn === document) return
	listeningOn = document
	document.addEventListener('copy', onOtherCopy)
	document.addEventListener('cut', onOtherCopy)
}

/** Copia um segredo e agenda a limpeza. Lança se a cópia falhar. */
export async function copySecret(text: string, clearMs: number = CLIPBOARD_CLEAR_MS): Promise<void> {
	const started = locks
	await navigator.clipboard.writeText(text)
	if (started !== locks) return clearIfStillOurs(text) // o cofre bloqueou enquanto a escrita não terminava
	cancelClipboardClear()
	// O próprio writeText não dispara o evento `copy`; só cópias do usuário (atalho do navegador) disparam.
	listen()
	pending = { text, timer: setTimeout(() => { const p = pending; pending = null; if (p) void clearIfStillOurs(p.text) }, clearMs) }
}

/** Cancela a limpeza pendente sem tocar na área de transferência. */
export function cancelClipboardClear(): void {
	if (pending) clearTimeout(pending.timer)
	pending = null
}

/** Limpa agora o que ainda for o segredo copiado (usado ao bloquear o cofre). */
export async function clearClipboardNow(): Promise<void> {
	locks++
	const p = pending
	if (!p) return
	cancelClipboardClear()
	await clearIfStillOurs(p.text)
}
