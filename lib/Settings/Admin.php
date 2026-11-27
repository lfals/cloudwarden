<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cofre\Settings;

use OCA\Cofre\AppInfo\Application;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\AppFramework\Services\IInitialState;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\Settings\ISettings;
use OCP\Util;

class Admin implements ISettings {
	public function __construct(
		private IAppConfig $appConfig,
		private IConfig $config,
		private IInitialState $initialState,
	) {
	}

	public function getForm(): TemplateResponse {
		$this->initialState->provideInitialState('admin', [
			'serverUrl' => $this->appConfig->getValueString(Application::APP_ID, 'server_url', ''),
			'debug' => $this->config->getSystemValueBool('debug', false),
		]);
		Util::addScript(Application::APP_ID, 'cofre-admin');
		Util::addStyle(Application::APP_ID, 'cofre-admin');
		return new TemplateResponse(Application::APP_ID, 'admin', [], '');
	}

	public function getSection(): string {
		return 'cofre';
	}

	public function getPriority(): int {
		return 10;
	}
}
