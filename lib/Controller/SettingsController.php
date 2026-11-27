<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cofre\Controller;

use OCA\Cofre\AppInfo\Application;
use OCA\Cofre\Service\ProxyPolicy;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\DataResponse;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IRequest;

/** Configuração do servidor Vaultwarden. Só administradores (sem #[NoAdminRequired]): a URL é definida pelo admin (D9/D20). */
class SettingsController extends Controller {
	public function __construct(
		IRequest $request,
		private IAppConfig $appConfig,
		private IConfig $config,
		private ProxyPolicy $policy,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	public function setServerUrl(string $url): DataResponse {
		$url = trim($url);
		if ($url === '') { // limpar a configuração
			$this->appConfig->deleteKey(Application::APP_ID, 'server_url');
			return new DataResponse(['serverUrl' => '']);
		}
		try {
			$clean = $this->policy->validateBaseUrl($url, $this->config->getSystemValueBool('debug', false));
		} catch (\InvalidArgumentException $e) {
			return new DataResponse(['message' => $e->getMessage()], Http::STATUS_BAD_REQUEST);
		}
		$this->appConfig->setValueString(Application::APP_ID, 'server_url', $clean);
		return new DataResponse(['serverUrl' => $clean]);
	}
}
