<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Service\ProvisioningService;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCP\Http\Client\IClient;
use OCP\Http\Client\IClientService;
use OCP\Http\Client\IResponse;
use OCP\IAppConfig;
use OCP\ICacheFactory;
use OCP\IConfig;
use OCP\IMemcache;
use OCP\IUser;
use OCP\IUserSession;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

final class ProvisioningServiceTest extends TestCase {
	private const BASE = 'https://vault.example.test';
	private const EMAIL = 'managed@example.test';
	private string $tokenFile;
	private IAppConfig&MockObject $appConfig;
	private IConfig&MockObject $config;
	private IUser&MockObject $user;
	private IClient&MockObject $client;
	private IClientService&MockObject $clients;
	private IMemcache&MockObject $cache;
	private ICacheFactory&MockObject $caches;
	private ProvisioningService $service;
	private bool $enabled = true;
	private string $boundUrl = self::BASE;
	private bool $editable = false;
	private string $email = self::EMAIL;
	private ?string $cached = 'aaa.bbb.ccc';

	protected function setUp(): void {
		$this->tokenFile = tempnam(sys_get_temp_dir(), 'cw-test-') ?: throw new \RuntimeException('temp file');
		file_put_contents($this->tokenFile, 'test-only-admin-credential');
		$this->appConfig = $this->createMock(IAppConfig::class);
		$this->appConfig->method('getValueBool')->willReturnCallback(fn () => $this->enabled);
		$this->appConfig->method('getValueString')->willReturnCallback(fn (string $app, string $key, string $default): string => $key === 'server_url' ? self::BASE : $default);
		$this->config = $this->createMock(IConfig::class);
		$this->config->method('getSystemValueString')->willReturnCallback(fn (string $key): string => match ($key) {
			'cloudwarden_provisioning_url' => $this->boundUrl,
			'cloudwarden_provisioning_token_file' => $this->tokenFile,
			default => '',
		});
		$this->user = $this->createMock(IUser::class);
		$this->user->method('isEnabled')->willReturn(true);
		$this->user->method('canChangeEmail')->willReturnCallback(fn () => $this->editable);
		$this->user->method('getSystemEMailAddress')->willReturnCallback(fn () => $this->email);
		$this->user->method('getEMailAddress')->willReturn('other@example.test');
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn($this->user);
		$this->client = $this->createMock(IClient::class);
		$this->clients = $this->createMock(IClientService::class);
		$this->clients->method('newClient')->willReturn($this->client);
		$this->cache = $this->createMock(IMemcache::class);
		$this->cache->method('get')->willReturnCallback(fn () => $this->cached);
		$this->caches = $this->createMock(ICacheFactory::class);
		$this->caches->method('isAvailable')->willReturn(true);
		$this->caches->method('createDistributed')->willReturn($this->cache);
		$this->service = new ProvisioningService($this->appConfig, $this->config, $session, $this->clients, $this->caches, new ProxyPolicy());
	}

	protected function tearDown(): void {
		unlink($this->tokenFile);
	}

	/** @param array<string,list<string>> $headers */
	private function response(int $status, string $body = '', array $headers = []): IResponse {
		$r = $this->createMock(IResponse::class);
		$r->method('getStatusCode')->willReturn($status);
		$r->method('getBody')->willReturn($body);
		$r->method('getHeaders')->willReturn($headers);
		return $r;
	}

	private function cacheKey(): string {
		return hash('sha256', self::BASE . "\0" . 'test-only-admin-credential');
	}

	private function absent(): IResponse {
		return $this->response(404, json_encode(['message' => "User doesn't exist"], JSON_THROW_ON_ERROR));
	}

	public function testDisabledNeverContactsVaultwarden(): void {
		$this->enabled = false;
		$this->client->expects($this->never())->method('get');
		$this->client->expects($this->never())->method('post');
		$this->assertSame(['email' => '', 'mode' => 'disabled'], $this->service->state());
	}

	public function testEditableOrInvalidSystemEmailDoesNotRevealAccountStatus(): void {
		$this->editable = true;
		$this->client->expects($this->never())->method('get');
		$this->client->expects($this->never())->method('post');
		$this->assertSame('missing_email', $this->service->state()['mode']);
		$this->editable = false;
		$this->email = 'not-an-email';
		$this->assertSame('missing_email', $this->service->state()['mode']);
	}

	public function testCredentialIsBoundToConfiguredOrigin(): void {
		$this->boundUrl = 'https://different.example.test';
		$this->client->expects($this->never())->method('get');
		$this->client->expects($this->never())->method('post');
		$this->assertFalse($this->service->configured());
		$this->assertSame('unavailable', $this->service->state()['mode']);
	}

	public function testOnlySessionSystemEmailIsQueried(): void {
		$this->email = '  MANAGED@EXAMPLE.TEST ';
		$this->client->expects($this->once())->method('get')->with(
			self::BASE . '/admin/users/by-mail/managed%40example.test',
			$this->callback(fn (array $options): bool => $options['allow_redirects'] === false && $options['headers']['Cookie'] === 'VW_ADMIN=aaa.bbb.ccc')
		)->willReturn($this->absent());
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'create'], $this->service->state());
	}

	public function testExistingAccountRequiresLogin(): void {
		$this->client->method('get')->willReturn($this->response(200, '{"email":"managed@example.test","userEnabled":true,"_status":0,"privateKey":"never-returned"}'));
		$this->assertSame(['email' => self::EMAIL, 'mode' => 'login'], $this->service->state());
		$this->client->expects($this->never())->method('post');
		$this->assertFalse($this->service->start());
	}

	public function testGeneric404IsNotMissingAccount(): void {
		$this->client->method('get')->willReturn($this->response(404, '<html>not found</html>'));
		$this->assertSame('unavailable', $this->service->state()['mode']);
	}

	/** @return array<string,array{int}> */
	public static function rejectedSessions(): array {
		return ['unauthorized' => [401], 'forbidden' => [403]];
	}

	#[DataProvider('rejectedSessions')]
	public function testRejectedAdminSessionIsDroppedFromCache(int $status): void {
		$this->client->method('get')->willReturn($this->response($status));
		$this->cache->expects($this->once())->method('remove')->with($this->cacheKey());
		$this->assertSame('unavailable', $this->service->state()['mode']);
	}

	public function testColdCacheLogsInPicksVwAdminCookieAndReleasesGuard(): void {
		$this->cached = null;
		$this->cache->expects($this->once())->method('add')->with($this->cacheKey() . ':attempt', true, 60)->willReturn(true);
		$this->cache->expects($this->once())->method('set')->with($this->cacheKey(), 'aaa.bbb.ccc', 600);
		$this->cache->expects($this->once())->method('remove')->with($this->cacheKey() . ':attempt');
		$this->client->expects($this->once())->method('post')->with(
			self::BASE . '/admin/',
			$this->callback(fn (array $options): bool => $options['form_params'] === ['token' => 'test-only-admin-credential'] && $options['allow_redirects'] === false)
		)->willReturn($this->response(200, '', ['Set-Cookie' => ['__cf_bm=zzz; Path=/', 'VW_ADMIN=aaa.bbb.ccc; Path=/admin; HttpOnly']]));
		$this->client->expects($this->once())->method('get')->with(
			$this->anything(),
			$this->callback(fn (array $options): bool => $options['headers']['Cookie'] === 'VW_ADMIN=aaa.bbb.ccc')
		)->willReturn($this->absent());
		$this->assertSame('create', $this->service->state()['mode']);
	}

	public function testLoginWithoutVwAdminCookieIsUnavailableAndKeepsGuard(): void {
		$this->cached = null;
		$this->cache->method('add')->willReturn(true);
		$this->cache->expects($this->never())->method('set');
		$this->cache->expects($this->never())->method('remove');
		$this->client->expects($this->never())->method('get');
		$this->client->method('post')->willReturn($this->response(200, '', ['Set-Cookie' => ['__cf_bm=zzz; Path=/']]));
		$this->assertSame('unavailable', $this->service->state()['mode']);
	}

	public function testHeldLoginGuardSkipsAdminLogin(): void {
		$this->cached = null;
		$this->cache->method('add')->willReturn(false);
		$this->client->expects($this->never())->method('post');
		$this->client->expects($this->never())->method('get');
		$this->assertSame('unavailable', $this->service->state()['mode']);
	}

	public function testVerificationCannotBeBypassedByUnverifiedTokenResponse(): void {
		$this->client->method('get')->willReturn($this->absent());
		$this->client->expects($this->once())->method('post')->with(
			self::BASE . '/identity/accounts/register/send-verification-email',
			$this->callback(fn (array $options): bool => $options['json'] === ['email' => self::EMAIL])
		)->willReturn($this->response(200, '"aaa.bbb.ccc"'));
		$this->assertFalse($this->service->start());
	}

	public function testRegistrationBindsEmailAndUsesFixedKdfOnlyAfterVerification(): void {
		$this->client->method('get')->willReturn($this->absent());
		$posts = [];
		$this->client->expects($this->exactly(2))->method('post')->willReturnCallback(function (string $url, array $options) use (&$posts): IResponse {
			$posts[] = [$url, $options['json']];
			return $this->response(200);
		});
		$this->assertTrue($this->service->finish('aaa.bbb.ccc', base64_encode(str_repeat('a', 32)), '2.YQ==|YQ==|YQ==', 'YQ==', '2.YQ==|YQ==|YQ=='));
		$this->assertSame(self::BASE . '/identity/accounts/register/verification-email-clicked', $posts[0][0]);
		$this->assertSame(self::EMAIL, $posts[0][1]['email']);
		$this->assertSame(self::BASE . '/identity/accounts/register/finish', $posts[1][0]);
		$this->assertSame(self::EMAIL, $posts[1][1]['email']);
		$this->assertSame([1, 3, 64, 4], [$posts[1][1]['kdf'], $posts[1][1]['kdfIterations'], $posts[1][1]['kdfMemory'], $posts[1][1]['kdfParallelism']]);
	}

	public function testInvalidVerificationPreventsRegistration(): void {
		$this->client->method('get')->willReturn($this->absent());
		$this->client->expects($this->once())->method('post')->with(
			self::BASE . '/identity/accounts/register/verification-email-clicked',
			$this->anything()
		)->willReturn($this->response(400));
		$this->assertFalse($this->service->finish('aaa.bbb.ccc', base64_encode(str_repeat('a', 32)), '2.YQ==|YQ==|YQ==', 'YQ==', '2.YQ==|YQ==|YQ=='));
	}

	/** @return array<string,array{string,string,string,string}> */
	public static function malformedKeyMaterial(): array {
		$hash = base64_encode(str_repeat('a', 32));
		$enc = '2.YQ==|YQ==|YQ==';
		return [
			'hash not base64' => ['not base64!', $enc, 'YQ==', $enc],
			'hash wrong size' => [str_repeat('A', 48), $enc, 'YQ==', $enc],
			'key not an enc string' => [$hash, 'YQ==', 'YQ==', $enc],
			'public key not base64' => [$hash, $enc, '***', $enc],
			'private key not an enc string' => [$hash, $enc, 'YQ==', 'plain'],
		];
	}

	#[DataProvider('malformedKeyMaterial')]
	public function testMalformedKeyMaterialNeverReachesVaultwarden(string $hash, string $key, string $publicKey, string $privateKey): void {
		$this->client->method('get')->willReturn($this->absent());
		$this->client->expects($this->never())->method('post');
		$this->assertFalse($this->service->finish('aaa.bbb.ccc', $hash, $key, $publicKey, $privateKey));
	}

	public function testFinishIsRefusedWhenTheAccountAlreadyExists(): void {
		$this->client->method('get')->willReturn($this->response(200, '{"email":"managed@example.test","userEnabled":true,"_status":0}'));
		$this->client->expects($this->never())->method('post');
		$this->assertFalse($this->service->finish('aaa.bbb.ccc', base64_encode(str_repeat('a', 32)), '2.YQ==|YQ==|YQ==', 'YQ==', '2.YQ==|YQ==|YQ=='));
	}
}
