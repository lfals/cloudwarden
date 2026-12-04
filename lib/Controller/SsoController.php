<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Controller;

use OCA\Cloudwarden\AppInfo\Application;
use OCA\Cloudwarden\Service\AuthenticationMode;
use OCA\Cloudwarden\Service\ProvisioningService;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCA\Cloudwarden\Service\SsoService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\PasswordConfirmationRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataResponse;
use OCP\IAppConfig;
use OCP\IRequest;

final class SsoController extends Controller {
	public function __construct(
		IRequest $request,
		private IAppConfig $appConfig,
		private ProvisioningService $provisioning,
		private SsoService $sso,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[PasswordConfirmationRequired]
	public function configure(string $mode): DataResponse {
		if (!in_array($mode, [AuthenticationMode::PASSWORD, AuthenticationMode::PROVISIONING, AuthenticationMode::SSO], true)
			|| ($mode === AuthenticationMode::PROVISIONING && !$this->provisioning->configured())
			|| ($mode === AuthenticationMode::SSO && !$this->sso->configured())) {
			return new DataResponse([], Http::STATUS_BAD_REQUEST);
		}
		// One config key: mutually exclusive modes, no transient combination of boolean flags.
		$this->appConfig->setValueString(Application::APP_ID, 'authentication_mode', $mode);
		return new DataResponse(['mode' => $mode]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 3, period: 300)]
	public function initialize(string $hash, string $key, string $publicKey, string $privateKey): DataResponse {
		try {
			if ($this->sso->initialize($this->request->getHeader(ProxyPolicy::TOKEN_HEADER), $hash, $key, $publicKey, $privateKey)) {
				return new DataResponse(['created' => true]);
			}
		} catch (\Throwable) {
			// Never expose upstream tokens, bodies or exception messages.
		}
		return new DataResponse([], Http::STATUS_BAD_REQUEST);
	}
}
