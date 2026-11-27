<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cofre\AppInfo;

use OCP\AppFramework\App;

class Application extends App {
	public const APP_ID = 'cofre';

	public function __construct() {
		parent::__construct(self::APP_ID);
	}
}
