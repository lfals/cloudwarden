// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Entrega um arquivo ao usuário pelo navegador. O conteúdo vem do bloco de memória em claro, então o link temporário é
 * revogado logo depois e o chamador deve zerar `data` quando terminar.
 */
export function saveFile(name: string, data: Uint8Array): void {
	const url = URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: 'application/octet-stream' }))
	const a = document.createElement('a')
	a.href = url
	a.download = name
	a.rel = 'noopener'
	a.style.display = 'none'
	document.body.appendChild(a)
	a.click()
	a.remove()
	setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
