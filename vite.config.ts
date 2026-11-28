// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createAppConfig } from '@nextcloud/vite-config'

export default createAppConfig({
	main: 'src/main.ts',
	admin: 'src/admin.ts',
}, {
	config: { test: { environment: 'node', include: ['tests/unit/**/*.spec.ts'] } } as never,
})
