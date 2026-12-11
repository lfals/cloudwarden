// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// WebAuthn com a extensão PRF. Não há verificação no servidor: a credencial só serve para obter, após a
// verificação do usuário, um segredo estável que abre o registro local. O desafio é aleatório e descartado.
import { t } from '@nextcloud/l10n'
import { randomBytes } from '../crypto/quickUnlock'

const bs = (b: Uint8Array): BufferSource => b as unknown as BufferSource

/** O autenticador escolhido não oferece PRF. A mensagem é traduzida para a UI. */
export class PrfUnsupportedError extends Error {
	constructor() { super(t('cloudwarden', 'This authenticator cannot be used for quick unlock. Try another one.')) }
}

/** O pedido foi recusado, cancelado ou expirou no autenticador. */
export const isPromptDismissed = (e: unknown): boolean => (e as { name?: unknown } | null)?.name === 'NotAllowedError'

/** `rp.id` precisa ser um domínio: o WebAuthn não aceita endereço IP. */
const isIpAddress = (host: string) => /^[\d.]+$/.test(host) || host.includes(':')

/**
 * Contexto seguro, WebAuthn e um navegador que não negue o PRF. Chave ausente em `getClientCapabilities` quer dizer
 * "desconhecido": o Safari tem PRF e não o lista. Nesse caso quem decide é a criação da credencial, que falha com
 * PrfUnsupportedError sem gravar nada. Sem `getClientCapabilities` a opção não aparece.
 */
export async function passkeySupported(): Promise<boolean> {
	try {
		if (!globalThis.isSecureContext || !globalThis.indexedDB || isIpAddress(globalThis.location.hostname)) return false
		const api = globalThis.PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> } | undefined
		if (!api?.getClientCapabilities || !globalThis.navigator.credentials) return false
		return (await api.getClientCapabilities())['extension:prf'] !== false
	} catch {
		return false
	}
}

interface PrfResults { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } }

/** Onde a passkey ficou, quando dá para saber. Serve só para dar nome ao botão. */
export type PasskeyKind = 'touchId' | 'appleBiometrics' | 'windowsHello' | 'securityKey'

// AAGUIDs publicados: o gerenciador que guardou a passkey.
const APPLE = [
	'fbfc3007154e4ecc8c0b6e020557d7bd', // Senhas da Apple
	'dd4ec289e01d41c9bb8970fa845d4bf2', // Chaves do iCloud gerenciadas
	'adce000235bcc60a648b0b25f1f55503', // perfil do Chrome no Mac
]
const WINDOWS_HELLO = ['08987058cadc4b81b6e130de50dcbe96', '9ddd1817af5a4672a2b93e3dd95000a9', '6028b017b1d44c02b4b3afcdafc96bb2']

/** AAGUID dos dados do autenticador: 16 bytes depois do hash do rpId, das flags e do contador. */
function aaguid(credential: PublicKeyCredential): string {
	const data = new Uint8Array((credential.response as AuthenticatorAttestationResponse).getAuthenticatorData())
	return Array.from(data.subarray(37, 53), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** undefined quando não há certeza (outro gerenciador, celular por QR code, navegador que omite os dados). */
function passkeyKind(credential: PublicKeyCredential): PasskeyKind | undefined {
	try {
		if (credential.authenticatorAttachment === 'cross-platform') {
			const transports = (credential.response as AuthenticatorAttestationResponse).getTransports()
			const physical = transports.some((v) => v === 'usb' || v === 'nfc' || v === 'ble')
			return physical && !transports.includes('hybrid') ? 'securityKey' : undefined
		}
		if (credential.authenticatorAttachment !== 'platform') return undefined
		const id = aaguid(credential)
		if (WINDOWS_HELLO.includes(id)) return 'windowsHello'
		if (!APPLE.includes(id)) return undefined
		const { userAgent, maxTouchPoints } = globalThis.navigator
		// O iPad se apresenta como Macintosh; o que o separa do Mac é a tela de toque.
		if (/iPhone|iPad/.test(userAgent) || (userAgent.includes('Macintosh') && maxTouchPoints > 1)) return 'appleBiometrics'
		return userAgent.includes('Macintosh') ? 'touchId' : undefined
	} catch {
		return undefined
	}
}

export function unlockLabel(kind: PasskeyKind | undefined): string {
	switch (kind) {
	case 'touchId': return t('cloudwarden', 'Unlock with Touch ID')
	case 'appleBiometrics': return t('cloudwarden', 'Unlock with Face ID or Touch ID')
	case 'windowsHello': return t('cloudwarden', 'Unlock with Windows Hello')
	case 'securityKey': return t('cloudwarden', 'Unlock with security key')
	default: return t('cloudwarden', 'Unlock with passkey')
	}
}

/** Cria a credencial deste dispositivo e devolve o id dela e onde ela ficou. */
export async function createPasskey(userName: string, signal: AbortSignal): Promise<{ id: Uint8Array; kind?: PasskeyKind }> {
	const host = globalThis.location.hostname
	const credential = await globalThis.navigator.credentials.create({
		signal,
		publicKey: {
			rp: { id: host, name: 'Cloudwarden' },
			// Id aleatório: reativar em outro navegador não sobrescreve uma passkey sincronizada que ainda está em uso.
			user: { id: bs(randomBytes(32)), name: userName, displayName: userName },
			challenge: bs(randomBytes(32)),
			pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
			authenticatorSelection: { userVerification: 'required', residentKey: 'discouraged' },
			attestation: 'none',
			extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
		},
	}) as PublicKeyCredential | null
	if (!credential) throw new PrfUnsupportedError()
	if ((credential.getClientExtensionResults() as PrfResults).prf?.enabled !== true) throw new PrfUnsupportedError()
	return { id: new Uint8Array(credential.rawId.slice(0)), kind: passkeyKind(credential) }
}

/** Segredo do PRF (32 bytes) para o `salt` dado. Quem chama deve zerá-lo. */
export async function evaluatePrf(credentialId: Uint8Array, salt: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
	const assertion = await globalThis.navigator.credentials.get({
		signal,
		publicKey: {
			rpId: globalThis.location.hostname,
			challenge: bs(randomBytes(32)),
			allowCredentials: [{ type: 'public-key', id: bs(credentialId) }],
			userVerification: 'required',
			extensions: { prf: { eval: { first: bs(salt) } } } as AuthenticationExtensionsClientInputs,
		},
	}) as PublicKeyCredential | null
	const first = (assertion?.getClientExtensionResults() as PrfResults | undefined)?.prf?.results?.first
	if (!first || first.byteLength < 32) throw new PrfUnsupportedError()
	return new Uint8Array(first)
}
