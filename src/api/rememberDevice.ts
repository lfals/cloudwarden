// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

// "Lembrar este dispositivo": o Vaultwarden devolve um token (provedor 5) que dispensa só o segundo fator por
// 30 dias neste `deviceIdentifier`. Ele NÃO substitui a senha mestra: sem ela o token não abre nada. Por isso pode
// ficar em localStorage, ao contrário dos tokens de sessão (D11), que ficam só em memória. Só é gravado se o
// usuário marcar a opção; um token recusado pelo servidor é apagado na hora.

const key = (email: string) => `cloudwarden.2faRemember.${email}`

export function getRememberedToken(normalizedEmail: string): string | null {
	try {
		return localStorage.getItem(key(normalizedEmail)) || null
	} catch {
		return null
	}
}

export function setRememberedToken(normalizedEmail: string, token: string): void {
	try {
		localStorage.setItem(key(normalizedEmail), token)
	} catch { /* armazenamento indisponível: o usuário só terá que informar o código de novo */ }
}

export function clearRememberedToken(normalizedEmail: string): void {
	try {
		localStorage.removeItem(key(normalizedEmail))
	} catch { /* ignora */ }
}
