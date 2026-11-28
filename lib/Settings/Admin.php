<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cofre\Settings;

use OCA\Cofre\AppInfo\Application;
use OCA\Cofre\Service\ProxyPolicy;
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
		private ProxyPolicy $policy,
	) {
	}

	#[\Override]
	public function getForm(): TemplateResponse {
		$debug = $this->config->getSystemValueBool('debug', false);
		$url = $this->appConfig->getValueString(Application::APP_ID, 'server_url', '');
		$valid = true;
		if ($url !== '') {
			try {
				$this->policy->validateBaseUrl($url, $debug);
			} catch (\InvalidArgumentException) {
				$valid = false; // ex.: http:// salvo com debug ligado e depois desligado: o proxy responde 503
			}
		}
		$this->initialState->provideInitialState('admin', ['serverUrl' => $url, 'debug' => $debug, 'valid' => $valid]);
		Util::addScript(Application::APP_ID, 'cofre-admin');
		Util::addStyle(Application::APP_ID, 'cofre-admin');
		return new TemplateResponse(Application::APP_ID, 'admin', [], '');
	}

	#[\Override]
	public function getSection(): string {
		return 'cofre';
	}

	#[\Override]
	public function getPriority(): int {
		return 10;
	}
}
