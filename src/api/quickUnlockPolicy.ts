// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { loadState } from '@nextcloud/initial-state'

/** O administrador pode desligar o desbloqueio rápido na instância. Sem o estado inicial vale o padrão: permitido. */
export function quickUnlockAllowed(): boolean {
	try { return loadState<boolean>('cloudwarden', 'quickUnlock', true) !== false } catch { return true }
}
