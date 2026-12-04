<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Controller;

use OCA\Cloudwarden\AppInfo\Application;
use OCA\Cloudwarden\Service\ProvisioningService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\PasswordConfirmationRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataResponse;
use OCP\IAppConfig;
use OCP\IRequest;

final class ProvisioningController extends Controller {
	public function __construct(
		IRequest $request,
		private ProvisioningService $provisioning,
		private IAppConfig $appConfig,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[PasswordConfirmationRequired]
	public function configure(bool $enabled): DataResponse {
		if ($enabled && !$this->provisioning->configured()) {
			return new DataResponse([], Http::STATUS_BAD_REQUEST);
		}
		$this->appConfig->setValueBool(Application::APP_ID, 'auto_create_accounts', $enabled);
		return new DataResponse(['enabled' => $enabled]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 3, period: 300)]
	public function start(): DataResponse {
		try {
			if ($this->provisioning->start()) {
				return new DataResponse(['sent' => true]);
			}
		} catch (\Throwable) {
			// Do not expose upstream responses or credentials.
		}
		return new DataResponse([], Http::STATUS_BAD_REQUEST);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 6, period: 300)]
	public function finish(string $verificationToken, string $hash, string $key, string $publicKey, string $privateKey): DataResponse {
		try {
			if ($this->provisioning->finish($verificationToken, $hash, $key, $publicKey, $privateKey)) {
				return new DataResponse(['created' => true]);
			}
		} catch (\Throwable) {
			// Only a generic error crosses the browser boundary.
		}
		return new DataResponse([], Http::STATUS_BAD_REQUEST);
	}
}
