// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { CLIENT_NAME, CLIENT_VERSION, DEVICE_TYPE, authEmailHeader, deviceIdentifier } from './endpoints'

const url = (p: string) => generateUrl(`/apps/cofre/proxy/${p}`)
const base = { 'Bitwarden-Client-Version': CLIENT_VERSION, 'Bitwarden-Client-Name': CLIENT_NAME, 'Device-Type': String(DEVICE_TYPE) }

export interface Prelogin { kdf: number; kdfIterations: number; kdfMemory?: number | null; kdfParallelism?: number | null }

export async function prelogin(email: string): Promise<Prelogin> {
	return (await axios.post(url('identity/accounts/prelogin'), { email }, { headers: base })).data
}

export async function token(normalizedEmail: string, passwordHash: string): Promise<Record<string, unknown>> {
	const form = new URLSearchParams({
		grant_type: 'password', username: normalizedEmail, password: passwordHash,
		scope: 'api offline_access', client_id: CLIENT_NAME,
		deviceType: String(DEVICE_TYPE), deviceIdentifier: deviceIdentifier(), deviceName: 'cofre',
	})
	return (await axios.post(url('identity/connect/token'), form.toString(), {
		headers: { ...base, 'Content-Type': 'application/x-www-form-urlencoded', 'Auth-Email': authEmailHeader(normalizedEmail) },
	})).data
}

export async function sync(accessToken: string): Promise<Record<string, unknown>> {
	return (await axios.get(url('api/sync') + '?excludeDomains=true', {
		headers: { ...base, 'X-Cofre-Authorization': `Bearer ${accessToken}` },
	})).data
}
