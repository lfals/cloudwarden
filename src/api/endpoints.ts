// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Cabeçalhos do cliente centralizados (D2/D6): só aqui mudam quando o Bitwarden mudar.

export const CLIENT_VERSION = '2026.10.1'
export const CLIENT_NAME = 'web'
export const DEVICE_TYPE = 14 // UnknownBrowser

/** Auth-Email: base64url sem padding do e-mail normalizado. */
export function authEmailHeader(normalizedEmail: string): string {
	const bytes = new TextEncoder().encode(normalizedEmail)
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function deviceIdentifier(): string {
	try {
		const k = 'cloudwarden.deviceIdentifier'
		let id = localStorage.getItem(k)
		if (!id) {
			id = crypto.randomUUID()
			localStorage.setItem(k, id)
		}
		return id
	} catch {
		return crypto.randomUUID()
	}
}

/** O Vaultwarden mistura PascalCase e camelCase: lê a chave sem depender da caixa. */
export function pick<T = unknown>(obj: Record<string, unknown>, name: string): T | undefined {
	const k = Object.keys(obj).find((x) => x.toLowerCase() === name.toLowerCase())
	return k === undefined ? undefined : (obj[k] as T)
}
