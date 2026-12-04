<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Service;

use OCA\Cloudwarden\AppInfo\Application;
use OCP\Http\Client\IClientService;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\Lock\ILockingProvider;

final class SsoService {
	public function __construct(
		private IAppConfig $appConfig,
		private IConfig $config,
		private ProxyPolicy $policy,
		private ProvisioningService $provisioning,
		private IClientService $clients,
		private ILockingProvider $locks,
	) {
	}

	private function base(): string {
		$base = $this->policy->validateBaseUrl(
			$this->appConfig->getValueString(Application::APP_ID, 'server_url', ''),
			$this->config->getSystemValueBool('debug', false),
		);
		// Operator acknowledgement: the public Vaultwarden URL has the fixed callback bridge installed.
		if ($base !== $this->config->getSystemValueString('cloudwarden_sso_vault_url', '')) {
			throw new \RuntimeException('SSO callback bridge not configured for this URL');
		}
		return $base;
	}

	public function configured(): bool {
		try {
			$this->base();
			return true;
		} catch (\Throwable) {
			return false;
		}
	}

	public function enabled(): bool {
		return AuthenticationMode::get($this->appConfig) === AuthenticationMode::SSO;
	}

	/** @return array{email: string, mode: string, vaultUrl?: string} */
	public function state(): array {
		if (!$this->enabled()) {
			return ['email' => '', 'mode' => 'unavailable'];
		}
		$email = $this->provisioning->email();
		if ($email === '') {
			return ['email' => '', 'mode' => 'missing_email'];
		}
		try {
			return ['email' => $email, 'mode' => 'sso', 'vaultUrl' => $this->base()];
		} catch (\Throwable) {
			return ['email' => $email, 'mode' => 'unavailable'];
		}
	}

	/**
	 * First-use password initialization. The upstream bearer authorizes the user;
	 * the authenticated Nextcloud session additionally binds the managed email.
	 * No admin token, caller-supplied email, password or arbitrary upstream path.
	 */
	public function initialize(string $authorization, string $hash, string $key, string $publicKey, string $privateKey): bool {
		if (!$this->enabled() || preg_match('/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/D', $authorization) !== 1
			|| strlen($authorization) > 16384 || !ProvisioningService::validBase64($hash, 44)
			|| strlen((string)base64_decode($hash, true)) !== 32
			|| !ProvisioningService::validBase64($publicKey, 1024)
			|| !ProvisioningService::validEncryptedKey($key, 512)
			|| !ProvisioningService::validEncryptedKey($privateKey, 4096)) {
			return false;
		}
		$email = $this->provisioning->email();
		if ($email === '') {
			return false;
		}
		$base = $this->base();
		$lock = 'cloudwarden/sso-initialize/' . hash('sha256', $base . "\0" . $email);
		$this->locks->acquireLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
		try {
			$options = [
				'headers' => ['Authorization' => $authorization, 'Accept' => 'application/json', 'Content-Type' => 'application/json'],
				'allow_redirects' => false,
				'http_errors' => false,
				'timeout' => 8,
				'connect_timeout' => 3,
				'nextcloud' => ['allow_local_address' => true],
			];
			$client = $this->clients->newClient();
			$response = $client->get($base . '/api/accounts/profile', $options);
			$profile = json_decode((string)$response->getBody(), true);
			if ($response->getStatusCode() !== 200 || !is_array($profile)
				|| ($profile['email'] ?? null) !== $email || ($profile['_status'] ?? null) !== 1
				|| ($profile['emailVerified'] ?? null) !== true) {
				return false;
			}
			// Vaultwarden rejects initialized accounts and is the authority for account state.
			$response = $client->post($base . '/api/accounts/set-password', $options + ['json' => [
				'masterPasswordHash' => $hash,
				'key' => $key,
				'keys' => ['publicKey' => $publicKey, 'encryptedPrivateKey' => $privateKey],
				'kdf' => 1,
				'kdfIterations' => 3,
				'kdfMemory' => 64,
				'kdfParallelism' => 4,
			]]);
			return $response->getStatusCode() === 200;
		} finally {
			$this->locks->releaseLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
		}
	}
}
