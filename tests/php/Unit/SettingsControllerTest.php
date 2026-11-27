<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cofre\Tests\Unit;

use OCA\Cofre\Controller\SettingsController;
use OCA\Cofre\Service\ProxyPolicy;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IRequest;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

final class SettingsControllerTest extends TestCase {
	private IAppConfig&MockObject $appConfig;
	private bool $debug = false;

	private function controller(): SettingsController {
		$this->appConfig = $this->createMock(IAppConfig::class);
		$config = $this->createMock(IConfig::class);
		$config->method('getSystemValueBool')->willReturnCallback(fn () => $this->debug);
		return new SettingsController($this->createMock(IRequest::class), $this->appConfig, $config, new ProxyPolicy());
	}

	public function testSavesNormalizedHttpsUrl(): void {
		$c = $this->controller();
		$this->appConfig->expects($this->once())->method('setValueString')->with('cofre', 'server_url', 'https://vault.ts.net');
		$res = $c->setServerUrl('  https://vault.ts.net/  ');
		$this->assertSame(200, $res->getStatus());
		$this->assertSame(['serverUrl' => 'https://vault.ts.net'], $res->getData());
	}

	#[DataProvider('invalid')]
	public function testRejectsInvalidUrlWithoutSaving(string $url): void {
		$c = $this->controller();
		$this->appConfig->expects($this->never())->method('setValueString');
		$res = $c->setServerUrl($url);
		$this->assertSame(400, $res->getStatus());
		$this->assertArrayHasKey('message', $res->getData());
	}

	public static function invalid(): array {
		return [['http://vault.ts.net'], ['https://u:p@x.com'], ['https://x.com/?a=1'], ['ftp://x'], ['javascript:alert(1)'], ['vault.ts.net']];
	}

	public function testHttpOnlyInDebug(): void {
		$this->debug = true;
		$c = $this->controller();
		$this->appConfig->expects($this->once())->method('setValueString')->with('cofre', 'server_url', 'http://vw-dev:80');
		$this->assertSame(200, $c->setServerUrl('http://vw-dev:80')->getStatus());
	}

	public function testEmptyClearsTheSetting(): void {
		$c = $this->controller();
		$this->appConfig->expects($this->once())->method('deleteKey')->with('cofre', 'server_url');
		$this->assertSame(['serverUrl' => ''], $c->setServerUrl('   ')->getData());
	}

	public function testActionIsAdminOnly(): void {
		// Sem #[NoAdminRequired]: o AppFramework recusa quem não é administrador.
		$m = new \ReflectionMethod(SettingsController::class, 'setServerUrl');
		$names = array_map(fn ($a) => $a->getName(), $m->getAttributes());
		$this->assertNotContains('OCP\\AppFramework\\Http\\Attribute\\NoAdminRequired', $names);
		$this->assertNotContains('OCP\\AppFramework\\Http\\Attribute\\PublicPage', $names);
	}
}
