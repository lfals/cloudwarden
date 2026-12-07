<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Service\AuthenticationMode;
use OCA\Cloudwarden\Service\ProvisioningService;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCA\Cloudwarden\Service\SsoService;
use OCP\Http\Client\IClient;
use OCP\Http\Client\IClientService;
use OCP\Http\Client\IResponse;
use OCP\IAppConfig;
use OCP\ICache;
use OCP\ICacheFactory;
use OCP\IConfig;
use OCP\IUser;
use OCP\IUserSession;
use OCP\Lock\ILockingProvider;
use OCP\Lock\LockedException;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

final class SsoServiceTest extends TestCase {
	private const BASE = 'https://vault.example.test';
	private const EMAIL = 'managed@example.test';
	private IAppConfig&MockObject $appConfig;
	private IConfig&MockObject $config;
	private IClient&MockObject $client;
	private SsoService $sso;
	private ILockingProvider&MockObject $locks;
	private string $mode = 'sso';
	private string $bound = self::BASE;
	private bool $editable = false;
	private ICache&MockObject $cache;

	protected function setUp(): void {
		$this->appConfig = $this->createMock(IAppConfig::class);
		$this->appConfig->method('getValueString')->willReturnCallback(fn (string $app, string $key, string $default): string => match ($key) {
			'authentication_mode' => $this->mode,
			'server_url' => self::BASE,
			default => $default,
		});
		$this->config = $this->createMock(IConfig::class);
		$this->config->method('getSystemValueString')->willReturnCallback(fn (string $key): string => $key === 'cloudwarden_sso_vault_url' ? $this->bound : '');
		$user = $this->createMock(IUser::class);
		$user->method('isEnabled')->willReturn(true);
		$user->method('canChangeEmail')->willReturnCallback(fn () => $this->editable);
		$user->method('getSystemEMailAddress')->willReturn(self::EMAIL);
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn($user);
		$this->client = $this->createMock(IClient::class);
		$clients = $this->createMock(IClientService::class);
		$clients->method('newClient')->willReturn($this->client);
		$policy = new ProxyPolicy();
		$provisioning = new ProvisioningService($this->appConfig, $this->config, $session, $clients, $this->createMock(ICacheFactory::class), $policy);
		$this->locks = $this->createMock(ILockingProvider::class);
		$this->cache = $this->createMock(ICache::class);
		$factory = $this->createMock(ICacheFactory::class);
		$factory->method('createDistributed')->willReturn($this->cache);
		$this->sso = new SsoService($this->appConfig, $this->config, $policy, $provisioning, $clients, $this->locks, $factory);
	}

	private function response(int $status, array $body = []): IResponse {
		$r = $this->createMock(IResponse::class);
		$r->method('getStatusCode')->willReturn($status);
		$r->method('getBody')->willReturn(json_encode($body, JSON_THROW_ON_ERROR));
		return $r;
	}

	private function initialize(): bool {
		return $this->sso->initialize('Bearer aaa.bbb.ccc', base64_encode(str_repeat('a', 32)), '2.YQ==|YQ==|YQ==', 'YQ==', '2.YQ==|YQ==|YQ==');
	}

	/** Replies to the credential-less token probes the way Vaultwarden does. */
	private function server(string $password, string $code = 'client_id cannot be blank'): void {
		$this->client->method('post')->willReturnCallback(function (string $url, array $options) use ($password, $code): IResponse {
			$this->assertSame(self::BASE . '/identity/connect/token', $url);
			$this->assertSame(['grant_type'], array_keys($options['body']), 'the probe must not carry credentials');
			$this->assertArrayNotHasKey('Authorization', $options['headers'] ?? []);
			$this->assertFalse($options['allow_redirects']);
			return $this->response(400, ['message' => $options['body']['grant_type'] === 'password' ? $password : $code]);
		});
	}

	public function testServerWithSsoAndPasswordKeepsBothSignIns(): void {
		$this->server('client_id cannot be blank');
		$this->cache->expects($this->once())->method('set')->with($this->anything(), 'enabled', 60);
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'sso', 'vaultUrl' => self::BASE], $this->sso->state());
	}

	public function testSsoOnlyServerIsReportedSoThePasswordFormIsHidden(): void {
		$this->server('SSO sign-in is required');
		$this->cache->expects($this->once())->method('set')->with($this->anything(), 'only', 60);
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'sso', 'vaultUrl' => self::BASE, 'ssoOnly' => true], $this->sso->state());
	}

	public function testServerWithSsoTurnedOffOffersNoSso(): void {
		$this->server('client_id cannot be blank', 'SSO sign-in is not available');
		$this->cache->expects($this->once())->method('set')->with($this->anything(), 'disabled', 60);
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'disabled'], $this->sso->state());
	}

	public function testUnreadableServerKeepsBothSignInsAndIsRememberedBriefly(): void {
		$this->client->method('post')->willThrowException(new \RuntimeException('unreachable'));
		$this->cache->expects($this->once())->method('set')->with($this->anything(), 'unknown', 15);
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'sso', 'vaultUrl' => self::BASE], $this->sso->state());
	}

	public function testUnexpectedSecondAnswerIsUnknown(): void {
		$this->server('client_id cannot be blank', 'something else');
		$this->cache->expects($this->once())->method('set')->with($this->anything(), 'unknown', 15);
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'sso', 'vaultUrl' => self::BASE], $this->sso->state());
	}

	public function testFailingCacheDoesNotBreakThePage(): void {
		$this->server('SSO sign-in is required');
		$this->cache->method('get')->willThrowException(new \RuntimeException('cache down'));
		$this->cache->method('set')->willThrowException(new \RuntimeException('cache down'));
		$this->assertTrue($this->sso->state()['ssoOnly'] ?? false);
	}

	public function testSsoOnlyWithoutManagedEmailDoesNotOfferThePasswordForm(): void {
		$this->editable = true;
		$this->server('SSO sign-in is required');
		$this->assertSame(['email' => '', 'mode' => 'missing_email', 'ssoOnly' => true], $this->sso->state());
	}

	public function testWithoutManagedEmailAndSsoTurnedOffThereIsNothingToWarnAbout(): void {
		$this->editable = true;
		$this->server('client_id cannot be blank', 'SSO sign-in is not available');
		$this->assertSame(['email' => '', 'mode' => 'disabled'], $this->sso->state());
	}

	public function testWithoutManagedEmailAndUnreadableServerKeepsThePasswordForm(): void {
		$this->editable = true;
		$this->client->method('post')->willThrowException(new \RuntimeException('unreachable'));
		$this->assertSame(['email' => '', 'mode' => 'missing_email'], $this->sso->state());
	}

	public function testCachedServerPolicyAvoidsNewRequests(): void {
		$this->cache->method('get')->willReturn('only');
		$this->client->expects($this->never())->method('post');
		$this->assertTrue($this->sso->state()['ssoOnly'] ?? false);
	}

	public function testStateUsesOnlyManagedEmailAndNoAdministrativeCredential(): void {
		$this->client->expects($this->never())->method('get');
		$this->server('client_id cannot be blank');
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'sso', 'vaultUrl' => self::BASE], $this->sso->state());
		$this->editable = true;
		$this->assertSame('missing_email', $this->sso->state()['mode']);
	}

	public function testSsoIsOptInAndBoundToConfiguredCallbackBridge(): void {
		$this->client->expects($this->never())->method('get');
		$this->client->expects($this->never())->method('post');
		$this->mode = AuthenticationMode::PASSWORD;
		$this->assertFalse($this->sso->enabled());
		$this->assertFalse($this->initialize());
		$this->mode = AuthenticationMode::SSO;
		$this->bound = 'https://other.example.test';
		$this->assertFalse($this->sso->configured());
		$this->assertSame('unavailable', $this->sso->state()['mode']);
	}

	public function testInitializedOrUnverifiedOrOtherAccountCannotBeInitialized(): void {
		$this->client->expects($this->never())->method('post');
		$this->client->method('get')->willReturnOnConsecutiveCalls(
			$this->response(200, ['email' => self::EMAIL, '_status' => 0, 'emailVerified' => true]),
			$this->response(200, ['email' => self::EMAIL, '_status' => 1, 'emailVerified' => false]),
			$this->response(200, ['email' => 'other@example.test', '_status' => 1, 'emailVerified' => true]),
			$this->response(401),
		);
		for ($i = 0; $i < 4; $i++) {
			$this->assertFalse($this->initialize());
		}
	}

	public function testFirstUseOnlySendsFixedEncryptedPayloadToAuthenticatedApi(): void {
		$this->locks->expects($this->once())->method('acquireLock')->with($this->stringStartsWith('cloudwarden/sso-initialize/'), ILockingProvider::LOCK_EXCLUSIVE);
		$this->locks->expects($this->once())->method('releaseLock')->with($this->stringStartsWith('cloudwarden/sso-initialize/'), ILockingProvider::LOCK_EXCLUSIVE);
		$this->client->expects($this->once())->method('get')->with(self::BASE . '/api/accounts/profile', $this->callback(fn (array $o): bool =>
			$o['headers']['Authorization'] === 'Bearer aaa.bbb.ccc' && $o['allow_redirects'] === false))
			->willReturn($this->response(200, ['email' => self::EMAIL, '_status' => 1, 'emailVerified' => true]));
		$this->client->expects($this->once())->method('post')->with(self::BASE . '/api/accounts/set-password',
			$this->callback(fn (array $o): bool => $o['headers']['Authorization'] === 'Bearer aaa.bbb.ccc'
				&& $o['allow_redirects'] === false
				&& $o['json']['kdf'] === 1
				&& $o['json']['kdfIterations'] === 3
				&& $o['json']['kdfMemory'] === 64
				&& !isset($o['json']['email'])
				&& !isset($o['json']['password'])
				&& $o['json']['keys']['encryptedPrivateKey'] === '2.YQ==|YQ==|YQ=='))
			->willReturn($this->response(200));
		$this->assertTrue($this->initialize());
	}

	public function testConcurrentInitializationDoesNotCallUpstream(): void {
		$this->locks->expects($this->once())->method('acquireLock')->willThrowException(new LockedException('fixture'));
		$this->locks->expects($this->never())->method('releaseLock');
		$this->client->expects($this->never())->method('get');
		$this->client->expects($this->never())->method('post');
		$this->expectException(LockedException::class);
		$this->initialize();
	}

	public function testInvalidBearerOrUnmanagedEmailCannotCallUpstream(): void {
		$this->client->expects($this->never())->method('get');
		$this->client->expects($this->never())->method('post');
		$this->assertFalse($this->sso->initialize('Bearer invalid', 'hash', 'key', 'public', 'private'));
		$this->editable = true;
		$this->assertFalse($this->initialize());
	}
}
