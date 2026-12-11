<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Service;

use OCA\Cloudwarden\AppInfo\Application;
use OCP\IAppConfig;

/** Whether the administrator lets this instance offer quick unlock (passkey). Allowed unless turned off. */
final class QuickUnlock {
	public const CONFIG_KEY = 'quick_unlock';

	public static function allowed(IAppConfig $config): bool {
		return $config->getValueBool(Application::APP_ID, self::CONFIG_KEY, true);
	}
}
