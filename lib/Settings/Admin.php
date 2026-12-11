<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Settings;

use OCA\Cloudwarden\AppInfo\Application;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCA\Cloudwarden\Service\ProvisioningService;
use OCA\Cloudwarden\Service\DisplayName;
use OCA\Cloudwarden\Service\QuickUnlock;
use OCA\Cloudwarden\Service\AuthenticationMode;
use OCA\Cloudwarden\Service\SsoService;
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
		private ProvisioningService $provisioning,
		private SsoService $sso,
		private DisplayName $displayName,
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
		$this->initialState->provideInitialState('admin', ['displayName' => $this->displayName->configured(), 'appName' => $this->displayName->get(), 'serverUrl' => $url, 'debug' => $debug, 'valid' => $valid, 'authenticationMode' => AuthenticationMode::get($this->appConfig), 'provisioningConfigured' => $this->provisioning->configured(), 'ssoConfigured' => $this->sso->configured(), 'quickUnlock' => QuickUnlock::allowed($this->appConfig)]);
		Util::addScript(Application::APP_ID, 'cloudwarden-admin');
		Util::addStyle(Application::APP_ID, 'cloudwarden-admin');
		return new TemplateResponse(Application::APP_ID, 'admin', [], '');
	}

	#[\Override]
	public function getSection(): string {
		return 'cloudwarden';
	}

	#[\Override]
	public function getPriority(): int {
		return 10;
	}
}
