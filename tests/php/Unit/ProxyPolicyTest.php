<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cofre\Tests\Unit;

use OCA\Cofre\Service\ProxyPolicy;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class ProxyPolicyTest extends TestCase {
	private ProxyPolicy $p;

	protected function setUp(): void {
		$this->p = new ProxyPolicy();
	}

	public function testAllowsPhase1Routes(): void {
		$this->assertSame('identity/accounts/prelogin', $this->p->resolve('POST', 'identity/accounts/prelogin'));
		$this->assertSame('identity/connect/token', $this->p->resolve('POST', '/identity/connect/token'));
		$this->assertSame('api/sync', $this->p->resolve('GET', 'api/sync'));
	}

	#[DataProvider('denied')]
	public function testDenies(string $method, string $path): void {
		$this->assertNull($this->p->resolve($method, $path));
	}

	public static function denied(): array {
		return [
			'método errado' => ['GET', 'identity/connect/token'],
			'escrita fora da fase' => ['POST', 'api/ciphers'],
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
			'X-Cofre-Authorization' => 'Bearer abc',
			'Cookie' => 'secret',
			'Authorization' => 'Bearer nextcloud',
			'X-Forwarded-For' => '1.2.3.4',
		]);
		$this->assertSame('Bearer abc', $out['Authorization']);
		$this->assertArrayNotHasKey('Cookie', $out);
		$this->assertArrayNotHasKey('X-Forwarded-For', $out);
		$this->assertArrayNotHasKey('X-Cofre-Authorization', $out);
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
