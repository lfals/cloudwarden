<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Service;

use OCA\Cloudwarden\AppInfo\Application;
use OCP\Http\Client\IClientService;
use OCP\Http\Client\IResponse;
use OCP\IAppConfig;
use OCP\ICacheFactory;
use OCP\IConfig;
use OCP\IMemcache;
use OCP\IUserSession;

/**
 * Optional first-use registration, restricted to the logged-in user's managed email.
 * The full Vaultwarden admin credential is configured by the server operator, never
 * sent to the browser, and used exclusively for a single-account status lookup.
 */
final class ProvisioningService {
	public function __construct(
		private IAppConfig $appConfig,
		private IConfig $config,
		private IUserSession $session,
		private IClientService $clients,
		private ICacheFactory $caches,
		private ProxyPolicy $policy,
	) {
	}

	public function enabled(): bool {
		return $this->appConfig->getValueBool(Application::APP_ID, 'auto_create_accounts', false);
	}

	private function base(): string {
		$base = $this->policy->validateBaseUrl(
			$this->appConfig->getValueString(Application::APP_ID, 'server_url', ''),
			$this->config->getSystemValueBool('debug', false),
		);
		// Never send a privileged token to a server chosen via the app UI.
		if ($base !== $this->config->getSystemValueString('cloudwarden_provisioning_url', '')) {
			throw new \RuntimeException('Provisioning URL mismatch');
		}
		return $base;
	}

	private function token(): string {
		$path = $this->config->getSystemValueString('cloudwarden_provisioning_token_file', '');
		$raw = $path !== '' && is_file($path) ? @file_get_contents($path, false, null, 0, 4097) : false;
		$token = is_string($raw) ? trim($raw) : '';
		if ($token === '' || strlen($token) > 4096) {
			throw new \RuntimeException('Missing provisioning credential');
		}
		return $token;
	}

	private function cache(): IMemcache {
		$cache = $this->caches->createDistributed('cloudwarden-provisioning');
		if (!$cache instanceof IMemcache || !$this->caches->isAvailable()) {
			throw new \RuntimeException('Provisioning requires a distributed cache');
		}
		return $cache;
	}

	public function configured(): bool {
		try {
			$this->base();
			$this->token();
			$this->cache();
			return true;
		} catch (\Throwable) {
			return false;
		}
	}

	/** No client-provided email, preferred/secondary address or inferred UID. */
	public function email(): string {
		$user = $this->session->getUser();
		if ($user === null || !$user->isEnabled() || $user->canChangeEmail()) {
			return '';
		}
		$email = strtolower(trim((string)$user->getSystemEMailAddress()));
		return filter_var($email, FILTER_VALIDATE_EMAIL) !== false && strlen($email) <= 254 ? $email : '';
	}

	/** @return array{email: string, mode: 'create'|'login'|'missing_email'|'unavailable'|'disabled'} */
	public function state(): array {
		if (!$this->enabled()) {
			return ['email' => '', 'mode' => 'disabled'];
		}
		$email = $this->email();
		if ($email === '') {
			return ['email' => '', 'mode' => 'missing_email'];
		}
		try {
			$base = $this->base();
			$token = $this->token();
			$cache = $this->cache();
			$key = hash('sha256', $base . "\0" . $token);
			$cookie = $cache->get($key);
			if (!is_string($cookie) || !self::validToken($cookie)) {
				// One login attempt per minute for the entire instance, including failures.
				// No sleep or unbounded retry in a page controller.
				if (!$cache->add($key . ':attempt', true, 60)) {
					return ['email' => $email, 'mode' => 'unavailable'];
				}
				$res = $this->clients->newClient()->post($base . '/admin/', $this->options() + [
					'form_params' => ['token' => $token],
				]);
				$cookie = $res->getStatusCode() === 200 ? self::adminCookie($res) : null;
				if ($cookie === null) {
					return ['email' => $email, 'mode' => 'unavailable'];
				}
				$cache->set($key, $cookie, 600);
				// Successful login: release the guard so a later cookie loss can re-login at once.
				$cache->remove($key . ':attempt');
			}

			$res = $this->clients->newClient()->get($base . '/admin/users/by-mail/' . rawurlencode($email), $this->options([
				'Cookie' => 'VW_ADMIN=' . $cookie,
				'Accept' => 'application/json',
			]));
			$status = $res->getStatusCode();
			if ($status === 401 || $status === 403) {
				$cache->remove($key);
			}
			// A reverse proxy's generic 404 is NOT evidence of a missing account.
			$data = json_decode((string)$res->getBody(), true);
			if ($status === 404 && is_array($data) && ($data['message'] ?? null) === "User doesn't exist") {
				return ['email' => $email, 'mode' => 'create'];
			}
			if ($status === 200 && is_array($data) && ($data['email'] ?? null) === $email && ($data['userEnabled'] ?? null) === true) {
				if (($data['_status'] ?? null) === 0) {
					return ['email' => $email, 'mode' => 'login'];
				}
				if (($data['_status'] ?? null) === 1) {
					return ['email' => $email, 'mode' => 'create']; // invited, not yet initialized
				}
			}
		} catch (\Throwable) {
			// Neither privileged response bodies nor exception messages reach the browser or logs.
		}
		return ['email' => $email, 'mode' => 'unavailable'];
	}

	/** @param array<string,string> $headers
	 * @return array<string,mixed>
	 */
	private function options(array $headers = []): array {
		return [
			'headers' => $headers,
			'allow_redirects' => false,
			'http_errors' => false,
			'timeout' => 8,
			'connect_timeout' => 3,
			'nextcloud' => ['allow_local_address' => true],
		];
	}

	/** IResponse::getHeader() returns only the first Set-Cookie; a proxy cookie may come before VW_ADMIN. */
	private static function adminCookie(IResponse $res): ?string {
		foreach ($res->getHeaders() as $name => $values) {
			if (strtolower((string)$name) !== 'set-cookie') {
				continue;
			}
			foreach ((array)$values as $value) {
				if (preg_match('/^\s*VW_ADMIN=([A-Za-z0-9_.-]+)(?:;|$)/', (string)$value, $m) === 1 && self::validToken($m[1])) {
					return $m[1];
				}
			}
		}
		return null;
	}

	public static function validToken(string $token): bool {
		return strlen($token) <= 8192 && preg_match('/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/D', $token) === 1;
	}

	/** @param array<string,mixed> $body */
	private function request(string $path, array $body): IResponse {
		return $this->clients->newClient()->post($this->base() . '/identity/accounts/register/' . $path, $this->options([
			'Accept' => 'application/json',
			'Content-Type' => 'application/json',
		]) + ['json' => $body]);
	}

	/** Only registered users with a managed email may request signup. */
	public function start(): bool {
		$state = $this->state();
		if ($state['mode'] !== 'create') {
			return false;
		}
		// A 200 containing a token means the Vaultwarden does not require email
		// verification. Do not expose that token or enable unverified enrollment.
		return $this->request('send-verification-email', ['email' => $state['email']])->getStatusCode() === 204;
	}

	public function finish(string $verificationToken, string $hash, string $key, string $publicKey, string $privateKey): bool {
		$state = $this->state();
		if ($state['mode'] !== 'create' || !self::validToken($verificationToken)) {
			return false;
		}
		if (!self::validBase64($hash, 44) || !self::validBase64($publicKey, 1024)
			|| !self::validEncryptedKey($key, 512) || !self::validEncryptedKey($privateKey, 4096)) {
			return false;
		}
		$email = $state['email'];
		$verified = $this->request('verification-email-clicked', [
			'email' => $email,
			'emailVerificationToken' => $verificationToken,
		]);
		if ($verified->getStatusCode() !== 200) {
			return false;
		}
		// Only fixed, supported Argon2id parameters and encrypted client material.
		// Vaultwarden validates the token's email again and rejects existing accounts.
		$res = $this->request('finish', [
			'email' => $email,
			'emailVerificationToken' => $verificationToken,
			'masterPasswordHash' => $hash,
			'kdf' => 1,
			'kdfIterations' => 3,
			'kdfMemory' => 64,
			'kdfParallelism' => 4,
			'userSymmetricKey' => $key,
			'userAsymmetricKeys' => [
				'publicKey' => $publicKey,
				'encryptedPrivateKey' => $privateKey,
			],
		]);
		return $res->getStatusCode() === 200;
	}

	private static function validBase64(string $s, int $max): bool {
		return $s !== '' && strlen($s) <= $max && base64_decode($s, true) !== false
			&& preg_match('/^[A-Za-z0-9+\/]+={0,2}$/D', $s) === 1;
	}

	private static function validEncryptedKey(string $s, int $max): bool {
		return strlen($s) <= $max && preg_match('/^2\.[A-Za-z0-9+\/]+=*\|[A-Za-z0-9+\/]+=*\|[A-Za-z0-9+\/]+=*$/D', $s) === 1;
	}
}
