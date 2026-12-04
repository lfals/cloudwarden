<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Service;

use OCA\Cloudwarden\AppInfo\Application;
use OCP\IAppConfig;

final class AuthenticationMode {
	public const PASSWORD = 'password';
	public const PROVISIONING = 'provisioning';
	public const SSO = 'sso';

	public static function get(IAppConfig $config): string {
		return $config->getValueString(Application::APP_ID, 'authentication_mode',
			$config->getValueBool(Application::APP_ID, 'auto_create_accounts', false) ? self::PROVISIONING : self::PASSWORD);
	}
}
