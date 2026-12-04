<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Service\ProxyPolicy;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class ProxyPolicyTest extends TestCase {
	private ProxyPolicy $p;

	protected function setUp(): void {
		$this->p = new ProxyPolicy();
	}

	private const ID = '5bb6c81e-e311-4e14-b508-d81f3f9701b7';

	public function testAllowsWriteRoutesWithStrictUuid(): void {
		$id = self::ID;
		foreach ([['POST', 'api/ciphers'], ['POST', 'api/folders'], ['PUT', "api/ciphers/$id"], ['PUT', "api/ciphers/$id/delete"],
			['PUT', "api/ciphers/$id/restore"], ['DELETE', "api/ciphers/$id"], ['PUT', "api/folders/$id"], ['DELETE', "api/folders/$id"]] as [$m, $p]) {
			$this->assertSame($p, $this->p->resolve($m, $p), "$m $p");
		}
	}

	/** @dataProvider writeDenied */
	#[DataProvider('writeDenied')]
	public function testDeniesDangerousWriteRoutes(string $method, string $path): void {
		$this->assertNull($this->p->resolve($method, $path), "$method $path");
	}

	public static function writeDenied(): array {
		$id = self::ID;
		return [
			'quebra de linha final' => ['POST', "api/folders\n"],
			'PUT sem id' => ['PUT', 'api/ciphers'],
			'id inválido' => ['PUT', 'api/ciphers/not-a-uuid'],
			'id com sufixo' => ['PUT', "api/ciphers/{$id}x"],
			'curinga' => ['PUT', 'api/ciphers/*'],
			'purge' => ['POST', 'api/ciphers/purge'],
			'share' => ['PUT', "api/ciphers/$id/share"],
			'delete admin' => ['PUT', "api/ciphers/$id/delete-admin"],
			'import' => ['POST', 'api/ciphers/import'],
			'apagar conta' => ['DELETE', 'api/accounts'],
			'trocar senha' => ['POST', 'api/accounts/password'],
			'delete no sync' => ['DELETE', 'api/sync'],
			'put no sync' => ['PUT', 'api/sync'],
			'delete em pasta sem id' => ['DELETE', 'api/folders'],
			'POST com id' => ['POST', "api/ciphers/$id"],
			'GET de cipher (use o sync)' => ['GET', "api/ciphers/$id"],
			'PATCH' => ['PATCH', "api/ciphers/$id"],
		];
	}

	public function testAllowsPhase1Routes(): void {
		$this->assertSame('identity/accounts/prelogin', $this->p->resolve('POST', 'identity/accounts/prelogin'));
		$this->assertSame('identity/connect/token', $this->p->resolve('POST', '/identity/connect/token'));
		$this->assertSame('api/sync', $this->p->resolve('GET', 'api/sync'));
		$this->assertSame('api/accounts/profile', $this->p->resolve('GET', 'api/accounts/profile'));
		$this->assertNull($this->p->resolve('POST', 'api/accounts/set-password'));
		$this->assertNull($this->p->resolve('PUT', 'api/accounts/profile'));
	}

	public function testAllowsOnlyThePublicEmailTwoFactorSendRoute(): void {
		$this->assertSame('api/two-factor/send-email-login', $this->p->resolve('POST', 'api/two-factor/send-email-login'));
		// As rotas que ligam/desligam o 2FA e as que enviam e-mail autenticadas continuam fora.
		foreach (['send-email', 'get-email', 'email', 'disable', 'get-authenticator', 'authenticator'] as $r) {
			$this->assertNull($this->p->resolve('POST', "api/two-factor/$r"), $r);
			$this->assertNull($this->p->resolve('PUT', "api/two-factor/$r"), $r);
		}
		$this->assertNull($this->p->resolve('GET', 'api/two-factor/send-email-login'));
		$this->assertNull($this->p->resolve('POST', 'api/two-factor/send-email-login/'));
	}

	public function testAllowsAttachmentRoutesWithStrictIds(): void {
		$c = '5bb6c81e-e311-4e14-b508-d81f3f9701b7'; $a = '4e2987a8fd83cc865d52';
		$this->assertSame("api/ciphers/$c/attachment/v2", $this->p->resolve('POST', "api/ciphers/$c/attachment/v2"));
		$this->assertSame("api/ciphers/$c/attachment/$a", $this->p->resolve('POST', "api/ciphers/$c/attachment/$a"));
		$this->assertSame("api/ciphers/$c/attachment/$a", $this->p->resolve('GET', "api/ciphers/$c/attachment/$a"));
		$this->assertSame("api/ciphers/$c/attachment/$a", $this->p->resolve('DELETE', "api/ciphers/$c/attachment/$a"));
		$this->assertSame("attachments/$c/$a", $this->p->resolve('GET', "attachments/$c/$a"));
		foreach ([
			['PUT', "api/ciphers/$c/attachment/$a"], ['GET', "api/ciphers/$c/attachment/v2"], ['POST', "attachments/$c/$a"],
			['GET', "attachments/$c/$a/extra"], ['GET', "attachments/não-é-uuid/$a"], ['GET', "attachments/$c/x"],
			['GET', "attachments/$c/../$a"], ['GET', "api/ciphers/$c/attachment/$a/"], ['DELETE', "api/ciphers/$c/attachment/v2"],
			['GET', "api/ciphers/$c/attachments"], ['POST', "api/ciphers/$c/attachment/$a/share"], ['GET', "attachments/$c/" . str_repeat('a', 65)],
		] as [$method, $path]) {
			$this->assertNull($this->p->resolve($method, $path), "$method $path");
		}
	}

	public function testClassifiesRoutesByBodyKind(): void {
		$c = '5bb6c81e-e311-4e14-b508-d81f3f9701b7'; $a = '4e2987a8fd83cc865d52';
		$this->assertSame('download', $this->p->kind('GET', "attachments/$c/$a"));
		$this->assertSame('upload', $this->p->kind('POST', "api/ciphers/$c/attachment/$a"));
		$this->assertSame('json', $this->p->kind('POST', "api/ciphers/$c/attachment/v2"));
		$this->assertSame('json', $this->p->kind('GET', "api/ciphers/$c/attachment/$a"));
		$this->assertSame('json', $this->p->kind('DELETE', "api/ciphers/$c/attachment/$a"));
		$this->assertSame('json', $this->p->kind('POST', 'identity/connect/token'));
	}

	#[DataProvider('denied')]
	public function testDenies(string $method, string $path): void {
		$this->assertNull($this->p->resolve($method, $path));
	}

	public static function denied(): array {
		return [
			'método errado' => ['GET', 'identity/connect/token'],
			'delete' => ['DELETE', 'api/sync'],
			'traversal' => ['GET', 'api/../admin'],
			'traversal codificado' => ['GET', 'api/%2e%2e/sync'],
			'barra dupla' => ['POST', 'identity//connect/token'],
			'sufixo' => ['GET', 'api/sync/extra'],
			'rota desconhecida' => ['GET', 'admin'],
		];
	}

	public function testHeadersAllowlistAndTokenRemap(): void {
		$out = $this->p->upstreamHeaders([
			'Content-Type' => 'application/json',
			'X-Cloudwarden-Authorization' => 'Bearer abc',
			'Cookie' => 'secret',
			'Authorization' => 'Bearer nextcloud',
			'X-Forwarded-For' => '1.2.3.4',
		]);
		$this->assertSame('Bearer abc', $out['Authorization']);
		$this->assertArrayNotHasKey('Cookie', $out);
		$this->assertArrayNotHasKey('X-Forwarded-For', $out);
		$this->assertArrayNotHasKey('X-Cloudwarden-Authorization', $out);
		$this->assertCount(2, $out);
	}

	public function testBaseUrlAcceptsIpsPortsAndPaths(): void {
		$this->assertSame('https://100.64.0.5:8443', $this->p->validateBaseUrl('https://100.64.0.5:8443/', false));
		$this->assertSame('https://vault.ts.net/sub', $this->p->validateBaseUrl('https://vault.ts.net/sub/', false));
		$this->assertSame('https://[::1]:8443', $this->p->validateBaseUrl('https://[::1]:8443', false));
	}

	public function testBaseUrl(): void {
		$this->assertSame('https://vault.ts.net', $this->p->validateBaseUrl('https://vault.ts.net/', false));
		$this->assertSame('http://vw-dev:80', $this->p->validateBaseUrl('http://vw-dev:80', true));
	}

	#[DataProvider('badUrls')]
	public function testBadBaseUrl(string $url, bool $debug): void {
		$this->expectException(\InvalidArgumentException::class);
		$this->p->validateBaseUrl($url, $debug);
	}

	public static function badUrls(): array {
		return [
			'http em produção' => ['http://vw-dev', false],
			'credenciais' => ['https://u:p@x.com', false],
			'query' => ['https://x.com/?a=1', false],
			'sem host' => ['https://', false],
			'esquema ftp' => ['ftp://x.com', true],
			'porta zero' => ['https://x.com:0', false],
			'porta alta' => ['https://x.com:70000', false],
			'espaço no caminho' => ['https://x.com/a b', false],
			'espaço no host' => ['https://x .com', false],
			'traversal' => ['https://x.com/a/../admin', false],
			'percent' => ['https://x.com/%2e%2e', false],
			'barra invertida' => ['https://x.com\\@evil.com', false],
			'caractere de controle' => ["https://x.com/\r\nHost: evil", false],
			'só senha' => ['https://:p@x.com', false],
			'host inválido' => ['https://-x-.com', false],
			'vazio' => ['', false],
		];
	}
}
