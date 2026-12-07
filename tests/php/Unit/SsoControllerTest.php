<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Controller\SsoController;
use OCA\Cloudwarden\Service\ProvisioningService;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCA\Cloudwarden\Service\SsoService;
use OCP\AppFramework\Http;
use OCP\Http\Client\IClientService;
use OCP\IAppConfig;
use OCP\ICacheFactory;
use OCP\IConfig;
use OCP\IRequest;
use OCP\IUserSession;
use OCP\Lock\ILockingProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

final class SsoControllerTest extends TestCase {
	private IAppConfig&MockObject $appConfig;

	private function controller(string $boundSsoUrl): SsoController {
		$this->appConfig = $this->createMock(IAppConfig::class);
		$this->appConfig->method('getValueString')->willReturnCallback(fn (string $app, string $key, string $default): string => $key === 'server_url' ? 'https://vault.example.test' : $default);
		$config = $this->createMock(IConfig::class);
		$config->method('getSystemValueString')->willReturnCallback(fn (string $key): string => $key === 'cloudwarden_sso_vault_url' ? $boundSsoUrl : '');
		$session = $this->createMock(IUserSession::class);
		$clients = $this->createMock(IClientService::class);
		$provisioning = new ProvisioningService($this->appConfig, $config, $session, $clients, $this->createMock(ICacheFactory::class), new ProxyPolicy());
		$sso = new SsoService($this->appConfig, $config, new ProxyPolicy(), $provisioning, $clients, $this->createMock(ILockingProvider::class), $this->createMock(ICacheFactory::class));
		return new SsoController($this->createMock(IRequest::class), $this->appConfig, $provisioning, $sso);
	}

	public function testUnknownModeIsRejectedWithoutSaving(): void {
		$controller = $this->controller('https://vault.example.test');
		$this->appConfig->expects($this->never())->method('setValueString');
		$this->assertSame(Http::STATUS_BAD_REQUEST, $controller->configure('unknown')->getStatus());
	}

	public function testManagedModesRequireTheirOwnConfiguration(): void {
		$controller = $this->controller('https://other.example.test');
		$this->appConfig->expects($this->never())->method('setValueString');
		$this->assertSame(Http::STATUS_BAD_REQUEST, $controller->configure('sso')->getStatus());
		$this->assertSame(Http::STATUS_BAD_REQUEST, $controller->configure('provisioning')->getStatus());
	}

	public function testConfiguredSsoAndPasswordModesAreSaved(): void {
		$controller = $this->controller('https://vault.example.test');
		$saved = [];
		$this->appConfig->method('setValueString')->willReturnCallback(function (string $app, string $key, string $value) use (&$saved): bool {
			$saved[$key] = $value;
			return true;
		});
		$this->assertSame(['mode' => 'sso'], $controller->configure('sso')->getData());
		$this->assertSame(['mode' => 'password'], $controller->configure('password')->getData());
		$this->assertSame('password', $saved['authentication_mode']);
	}
}
