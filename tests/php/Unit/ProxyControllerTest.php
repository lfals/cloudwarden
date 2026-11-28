<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Controller\ProxyController;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCP\AppFramework\Http;
use OCP\Http\Client\IClient;
use OCP\Http\Client\IClientService;
use OCP\Http\Client\IResponse;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IRequest;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

/** Controller com o corpo da requisição injetável (em produção vem de php://input). */
final class TestableProxyController extends ProxyController {
	public string|false $body = '';

	protected function readBody(int $max = 1048576): string|false {
		return $this->body;
	}
}

final class ProxyControllerTest extends TestCase {
	private IRequest&MockObject $request;
	private IClientService&MockObject $clients;
	private IClient&MockObject $client;
	private IAppConfig&MockObject $appConfig;
	private IConfig&MockObject $config;
	/** @var array<string, string> */
	private array $headers = [];
	private string $method = 'POST';
	private string $remoteAddress = '';
	private string $serverUrl = 'https://vault.example.ts.net';
	private bool $debug = false;

	protected function setUp(): void {
		$this->headers = [];
		$this->request = $this->createMock(IRequest::class);
		$this->request->method('getMethod')->willReturnCallback(fn () => $this->method);
		$this->request->method('getRemoteAddress')->willReturnCallback(fn () => $this->remoteAddress);
		$this->request->method('getHeader')->willReturnCallback(fn (string $h) => $this->headers[$h] ?? '');
		$this->client = $this->createMock(IClient::class);
		$this->clients = $this->createMock(IClientService::class);
		$this->clients->method('newClient')->willReturn($this->client);
		$this->appConfig = $this->createMock(IAppConfig::class);
		$this->appConfig->method('getValueString')->willReturnCallback(fn () => $this->serverUrl);
		$this->config = $this->createMock(IConfig::class);
		$this->config->method('getSystemValueBool')->willReturnCallback(fn () => $this->debug);
	}

	private function controller(string $body = ''): TestableProxyController {
		$c = new TestableProxyController($this->request, $this->clients, $this->appConfig, $this->config, new ProxyPolicy());
		$c->body = $body;
		return $c;
	}

	private function upstream(int $status = 200, string $body = '{"ok":true}'): IResponse&MockObject {
		$r = $this->createMock(IResponse::class);
		$r->method('getStatusCode')->willReturn($status);
		$r->method('getBody')->willReturn($body);
		return $r;
	}

	public function testDeniedRouteIs403AndNeverCallsUpstream(): void {
		$this->clients->expects($this->never())->method('newClient');
		foreach (['api/accounts', 'api/../admin', 'admin', 'identity//connect/token', 'api/ciphers/purge'] as $path) {
			$this->assertSame(Http::STATUS_FORBIDDEN, $this->controller()->forward($path)->getStatus(), $path);
		}
	}

	public function testWrongMethodForAllowedPathIs403(): void {
		$this->method = 'GET';
		$this->clients->expects($this->never())->method('newClient');
		$this->assertSame(403, $this->controller()->forward('identity/connect/token')->getStatus());
	}

	#[DataProvider('badServerUrls')]
	public function testMissingOrInvalidServerUrlIs503(string $url): void {
		$this->serverUrl = $url;
		$this->clients->expects($this->never())->method('newClient');
		$this->assertSame(503, $this->controller()->forward('identity/accounts/prelogin')->getStatus());
	}

	public static function badServerUrls(): array {
		return [[''], ['http://vw-dev'], ['https://u:p@x.com'], ['ftp://x.com'], ['https://x.com:0'], ['https://x.com/a b']];
	}

	public function testHttpIsAcceptedOnlyInDebug(): void {
		$this->serverUrl = 'http://vw-dev:80';
		$this->debug = true;
		$this->client->expects($this->once())->method('post')
			->with('http://vw-dev:80/identity/accounts/prelogin', $this->anything())->willReturn($this->upstream());
		$this->assertSame(200, $this->controller('{}')->forward('identity/accounts/prelogin')->getStatus());
	}

	public function testPostForwardsRawBodyAndOnlyAllowedHeaders(): void {
		$this->headers = [
			'Content-Type' => 'application/x-www-form-urlencoded',
			'Bitwarden-Client-Version' => '2026.10.1',
			'Auth-Email' => 'YUBiLmM',
			'X-Cloudwarden-Authorization' => 'Bearer tok',
			'Cookie' => 'nc_session=SEGREDO',
			'Authorization' => 'Bearer do-nextcloud',
			'X-Forwarded-For' => '6.6.6.6',
		];
		$captured = null;
		$this->client->expects($this->once())->method('post')->willReturnCallback(function (string $url, array $opts) use (&$captured) {
			$captured = [$url, $opts];
			return $this->upstream();
		});
		$body = 'grant_type=password&username=a%40b.c&password=h%2Bx%3D';
		$this->controller($body)->forward('identity/connect/token');

		[$url, $opts] = $captured;
		$this->assertSame('https://vault.example.ts.net/identity/connect/token', $url);
		$this->assertSame($body, $opts['body'], 'corpo repassado sem reinterpretar');
		$this->assertFalse($opts['allow_redirects']);
		$this->assertSame(15, $opts['timeout']);
		$this->assertTrue($opts['nextcloud']['allow_local_address'], 'só neste cliente (D8)');
		$h = $opts['headers'];
		$this->assertSame('Bearer tok', $h['Authorization'], 'token remontado a partir do X-Cloudwarden-Authorization');
		$this->assertSame('YUBiLmM', $h['Auth-Email']);
		foreach (['Cookie', 'X-Cloudwarden-Authorization'] as $leak) {
			$this->assertArrayNotHasKey($leak, $h);
		}
		$this->assertStringNotContainsString('do-nextcloud', json_encode($h));
	}

	public function testResponseHeadersAreHardened(): void {
		$this->client->method('post')->willReturn($this->upstream(200, '{"a":1}'));
		$res = $this->controller('{}')->forward('identity/accounts/prelogin');
		// Response::getHeaders() precisa do servidor completo (OC); aqui lê-se só o que o controller adicionou.
		$prop = new \ReflectionProperty(\OCP\AppFramework\Http\Response::class, 'headers');
		$h = $prop->getValue($res);
		$this->assertSame('application/json', $h['Content-Type']);
		$this->assertSame('nosniff', $h['X-Content-Type-Options']);
		$this->assertSame('no-store', $h['Cache-Control']);
		$this->assertSame('{"a":1}', $res->render());
	}

	#[DataProvider('outOfRangeStatuses')]
	public function testStatusOutsideTheHttpRangeBecomes502(int $status): void {
		$this->client->method('post')->willReturn($this->upstream($status, '{}'));
		$res = $this->controller('{}')->forward('identity/accounts/prelogin');
		$this->assertSame(502, $res->getStatus());
	}

	public static function outOfRangeStatuses(): array {
		return [[0], [99], [600], [999], [-1]];
	}

	public function testValidUpstreamStatusIsPassedThrough(): void {
		$this->client->method('post')->willReturn($this->upstream(429, '{}'));
		$this->assertSame(429, $this->controller('{}')->forward('identity/accounts/prelogin')->getStatus());
	}

	public function testClientIpComesFromTheServerNotFromTheBrowserHeader(): void {
		$this->remoteAddress = '203.0.113.7';
		$this->headers = ['X-Forwarded-For' => '6.6.6.6', 'X-Real-IP' => '6.6.6.6'];
		$captured = null;
		$this->client->method('post')->willReturnCallback(function (string $u, array $o) use (&$captured) { $captured = $o; return $this->upstream(); });
		$this->controller('{}')->forward('identity/accounts/prelogin');
		$this->assertSame('203.0.113.7', $captured['headers']['X-Forwarded-For']);
		$this->assertSame('203.0.113.7', $captured['headers']['X-Real-IP']);
	}

	#[DataProvider('unusableRemoteAddresses')]
	public function testNoIpHeadersWhenTheRemoteAddressIsMissingOrInvalid(string $remote): void {
		$this->remoteAddress = $remote;
		$this->headers = ['X-Forwarded-For' => '6.6.6.6'];
		$captured = null;
		$this->client->method('post')->willReturnCallback(function (string $u, array $o) use (&$captured) { $captured = $o; return $this->upstream(); });
		$this->controller('{}')->forward('identity/accounts/prelogin');
		$this->assertArrayNotHasKey('X-Forwarded-For', $captured['headers']);
		$this->assertArrayNotHasKey('X-Real-IP', $captured['headers']);
	}

	public static function unusableRemoteAddresses(): array {
		return [[''], ['não-é-ip'], ['1.2.3.4, 5.6.7.8']];
	}

	private const CIPHER = '5bb6c81e-e311-4e14-b508-d81f3f9701b7';
	private const ATT = '4e2987a8fd83cc865d52';
	private const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl';

	private function contentTypeOf(\OCP\AppFramework\Http\Response $res): string {
		return (new \ReflectionProperty(\OCP\AppFramework\Http\Response::class, 'headers'))->getValue($res)['Content-Type'];
	}

	public function testAttachmentUploadBecomesMultipartAndAcceptsLargeBodies(): void {
		$this->headers = ['Content-Type' => 'application/octet-stream', 'X-Cloudwarden-Authorization' => 'Bearer tok'];
		$captured = null;
		$this->client->expects($this->once())->method('post')->willReturnCallback(function (string $u, array $o) use (&$captured) { $captured = [$u, $o]; return $this->upstream(200, ''); });
		$file = str_repeat("\x00\xff", 1_500_000); // 3 MB: acima do limite de 1 MiB do JSON
		$res = $this->controller($file)->forward('api/ciphers/' . self::CIPHER . '/attachment/' . self::ATT);
		$this->assertSame(200, $res->getStatus());
		[$url, $opts] = $captured;
		$this->assertSame('https://vault.example.ts.net/api/ciphers/' . self::CIPHER . '/attachment/' . self::ATT, $url);
		$this->assertSame([['name' => 'data', 'contents' => $file, 'filename' => 'attachment']], $opts['multipart']);
		$this->assertArrayNotHasKey('body', $opts);
		$this->assertArrayNotHasKey('Content-Type', $opts['headers'], 'o Guzzle define o Content-Type com o boundary');
		$this->assertSame('Bearer tok', $opts['headers']['Authorization']);
		$this->assertSame(120, $opts['timeout']);
	}

	public function testAttachmentUploadOverTheLimitIs413(): void {
		$this->client->expects($this->never())->method('post');
		$res = $this->controller(str_repeat('a', \OCA\Cloudwarden\Service\ProxyPolicy::MAX_ATTACHMENT_BYTES + 1))->forward('api/ciphers/' . self::CIPHER . '/attachment/' . self::ATT);
		$this->assertSame(413, $res->getStatus());
	}

	public function testAttachmentMetadataStaysJsonWithTheSmallLimit(): void {
		$captured = null;
		$this->client->method('post')->willReturnCallback(function (string $u, array $o) use (&$captured) { $captured = $o; return $this->upstream(); });
		$this->controller('{"fileName":"x"}')->forward('api/ciphers/' . self::CIPHER . '/attachment/v2');
		$this->assertSame('{"fileName":"x"}', $captured['body']);
		$this->assertArrayNotHasKey('multipart', $captured);
		$this->assertSame(15, $captured['timeout']);
		$this->client->expects($this->never())->method('put');
		$this->assertSame(413, $this->controller(str_repeat('a', 1024 * 1024 + 1))->forward('api/ciphers/' . self::CIPHER . '/attachment/v2')->getStatus());
	}

	public function testAttachmentDownloadForwardsOnlyAValidTokenAndReturnsBinary(): void {
		$this->method = 'GET';
		$this->request->method('getParam')->willReturnCallback(fn (string $k) => $k === 'token' ? self::JWT : ($k === 'excludeDomains' ? 'true' : null));
		$bytes = "\x02" . random_bytes(100);
		$captured = null;
		$this->client->expects($this->once())->method('get')->willReturnCallback(function (string $u, array $o) use (&$captured, $bytes) { $captured = [$u, $o]; return $this->upstream(200, $bytes); });
		$res = $this->controller()->forwardGet('attachments/' . self::CIPHER . '/' . self::ATT);
		$this->assertSame('https://vault.example.ts.net/attachments/' . self::CIPHER . '/' . self::ATT . '?token=' . self::JWT, $captured[0], 'só o token vai na query');
		$this->assertSame($bytes, $res->render());
		$this->assertSame('application/octet-stream', $this->contentTypeOf($res));
		$this->assertArrayNotHasKey('body', $captured[1]);
	}

	#[DataProvider('badDownloadTokens')]
	public function testAttachmentDownloadRejectsMissingOrMalformedTokenBeforeCallingUpstream(?string $token): void {
		$this->method = 'GET';
		$this->request->method('getParam')->willReturnCallback(fn (string $k) => $k === 'token' ? $token : null);
		$this->client->expects($this->never())->method('get');
		$this->assertSame(400, $this->controller()->forwardGet('attachments/' . self::CIPHER . '/' . self::ATT)->getStatus());
	}

	public static function badDownloadTokens(): array {
		return [[null], [''], ['sem-pontos'], ['a.b'], ['a.b.c.d'], ['a.b.c/../x'], ['a.b.c?x=1'], ['a.b.c&token=outro'], [str_repeat('a', 3000) . '.b.c']];
	}

	public function testAttachmentDownloadErrorFromTheServerStaysJsonAndOversizedResponseIs502(): void {
		$this->method = 'GET';
		$this->request->method('getParam')->willReturnCallback(fn (string $k) => $k === 'token' ? self::JWT : null);
		$this->client->method('get')->willReturnOnConsecutiveCalls($this->upstream(404, '{"message":"x"}'), $this->upstream(200, str_repeat('a', \OCA\Cloudwarden\Service\ProxyPolicy::MAX_ATTACHMENT_BYTES + 1)));
		$err = $this->controller()->forwardGet('attachments/' . self::CIPHER . '/' . self::ATT);
		$this->assertSame(404, $err->getStatus()); $this->assertSame('application/json', $this->contentTypeOf($err));
		$this->assertSame(502, $this->controller()->forwardGet('attachments/' . self::CIPHER . '/' . self::ATT)->getStatus());
	}

	public function testOversizedBodyIs413(): void {
		$this->client->expects($this->never())->method('post');
		$res = $this->controller(str_repeat('a', 1024 * 1024 + 1))->forward('identity/accounts/prelogin');
		$this->assertSame(413, $res->getStatus());
	}

	public function testUnreadableBodyIs413(): void {
		$this->client->expects($this->never())->method('post');
		$c = $this->controller();
		$c->body = false;
		$this->assertSame(413, $c->forward('identity/accounts/prelogin')->getStatus());
	}

	public function testSecurityAttributesOnEveryAction(): void {
		// CSRF e login sempre ativos: nenhuma ação do proxy é pública nem dispensa o requesttoken.
		foreach (['forward', 'forwardGet', 'forwardPut', 'forwardDelete'] as $action) {
			$m = new \ReflectionMethod(ProxyController::class, $action);
			$names = array_map(fn ($a) => $a->getName(), $m->getAttributes());
			$this->assertNotContains('OCP\\AppFramework\\Http\\Attribute\\NoCSRFRequired', $names, $action);
			$this->assertNotContains('OCP\\AppFramework\\Http\\Attribute\\PublicPage', $names, $action);
			$this->assertContains('OCP\\AppFramework\\Http\\Attribute\\UserRateLimit', $names, $action);
		}
	}

	public function testPutForwardsBodyAndUsesThePutVerb(): void {
		$this->method = 'PUT';
		$id = '5bb6c81e-e311-4e14-b508-d81f3f9701b7';
		$captured = null;
		$this->client->expects($this->once())->method('put')->willReturnCallback(function (string $url, array $opts) use (&$captured) {
			$captured = [$url, $opts];
			return $this->upstream();
		});
		$this->client->expects($this->never())->method('post');
		$this->controller('{"name":"2.x"}')->forwardPut("api/ciphers/$id");
		$this->assertSame("https://vault.example.ts.net/api/ciphers/$id", $captured[0]);
		$this->assertSame('{"name":"2.x"}', $captured[1]['body']);
		$this->assertFalse($captured[1]['allow_redirects']);
	}

	public function testDeleteHasNoBodyAndUsesTheDeleteVerb(): void {
		$this->method = 'DELETE';
		$id = '5bb6c81e-e311-4e14-b508-d81f3f9701b7';
		$captured = null;
		$this->client->expects($this->once())->method('delete')->willReturnCallback(function (string $url, array $opts) use (&$captured) {
			$captured = [$url, $opts];
			return $this->upstream(200, '');
		});
		$this->controller('corpo-que-nao-deve-ir')->forwardDelete("api/ciphers/$id");
		$this->assertSame("https://vault.example.ts.net/api/ciphers/$id", $captured[0]);
		$this->assertArrayNotHasKey('body', $captured[1]);
	}

	public function testWriteVerbWithWrongRouteIs403(): void {
		$this->method = 'DELETE';
		$this->clients->expects($this->never())->method('newClient');
		foreach (['api/sync', 'api/accounts', 'api/ciphers', 'api/ciphers/nao-e-uuid'] as $p) {
			$this->assertSame(403, $this->controller()->forwardDelete($p)->getStatus(), $p);
		}
	}

	public function testBodyExactlyAtTheLimitIsAccepted(): void {
		$this->client->expects($this->once())->method('post')->willReturn($this->upstream());
		$this->assertSame(200, $this->controller(str_repeat('a', 1024 * 1024))->forward('identity/accounts/prelogin')->getStatus());
	}

	public function testGetNeverSendsABodyAndSyncWithoutParamHasNoQuery(): void {
		$this->method = 'GET';
		$captured = null;
		$this->client->expects($this->once())->method('get')->willReturnCallback(function (string $url, array $opts) use (&$captured) {
			$captured = [$url, $opts];
			return $this->upstream();
		});
		$this->controller('corpo-que-nao-deve-ir')->forwardGet('api/sync');
		$this->assertSame('https://vault.example.ts.net/api/sync', $captured[0]);
		$this->assertArrayNotHasKey('body', $captured[1]);
	}

	public function testEmptyTokenHeaderDoesNotCreateAuthorization(): void {
		$this->headers = ['X-Cloudwarden-Authorization' => '', 'Authorization' => 'Bearer do-nextcloud'];
		$captured = null;
		$this->client->method('post')->willReturnCallback(function (string $u, array $o) use (&$captured) {
			$captured = $o;
			return $this->upstream();
		});
		$this->controller('{}')->forward('identity/accounts/prelogin');
		$this->assertArrayNotHasKey('Authorization', $captured['headers']);
	}

	public function testUpstreamErrorResponsesAlsoGetTheHardenedHeaders(): void {
		$resp = $this->upstream(400, '{"m":1}');
		$this->client->method('post')->willThrowException(new class($resp) extends \Exception {
			public function __construct(private IResponse $r) { parent::__construct('400'); }
			public function getResponse(): IResponse { return $this->r; }
		});
		$res = $this->controller('{}')->forward('identity/connect/token');
		$h = (new \ReflectionProperty(\OCP\AppFramework\Http\Response::class, 'headers'))->getValue($res);
		$this->assertSame('nosniff', $h['X-Content-Type-Options']);
		$this->assertSame('no-store', $h['Cache-Control']);
		$this->assertSame('application/json', $h['Content-Type']);
	}

	public function testGetSyncForwardsOnlyTheKnownQuery(): void {
		$this->method = 'GET';
		$this->request->method('getParam')->willReturnCallback(fn (string $k) => $k === 'excludeDomains' ? 'true' : ($k === 'evil' ? '1' : null));
		$this->client->expects($this->once())->method('get')
			->with('https://vault.example.ts.net/api/sync?excludeDomains=true', $this->anything())->willReturn($this->upstream());
		$this->assertSame(200, $this->controller()->forwardGet('api/sync')->getStatus());
	}

	public function testUpstream400PassesStatusAndBodyThrough(): void {
		$resp = $this->upstream(400, '{"message":"Invalid TOTP code!"}');
		$ex = new class($resp) extends \Exception {
			public function __construct(private IResponse $r) { parent::__construct('400'); }
			public function getResponse(): IResponse { return $this->r; }
		};
		$this->client->method('post')->willThrowException($ex);
		$res = $this->controller('{}')->forward('identity/connect/token');
		$this->assertSame(400, $res->getStatus());
		$this->assertSame('{"message":"Invalid TOTP code!"}', $res->render());
	}

	public function testNetworkFailureWithoutResponseIs502AndLeaksNothing(): void {
		$this->client->method('post')->willThrowException(new \RuntimeException('cURL error: host 100.64.0.1 senha=SEGREDO'));
		$res = $this->controller('{}')->forward('identity/connect/token');
		$this->assertSame(502, $res->getStatus());
		$this->assertSame('', $res->render());
	}
}
