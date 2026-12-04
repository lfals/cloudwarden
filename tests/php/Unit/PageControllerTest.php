<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Controller\PageController;
use OCA\Cloudwarden\Service\ProvisioningService;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\ICacheFactory;
use OCP\Http\Client\IClientService;
use OCP\AppFramework\Services\IInitialState;
use OCP\IRequest;
use OCP\IUser;
use OCP\IUserSession;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class PageControllerTest extends TestCase {
	private function disabledProvisioning(IUserSession $session): ProvisioningService {
		return new ProvisioningService(
			$this->createMock(IAppConfig::class),
			$this->createMock(IConfig::class),
			$session,
			$this->createMock(IClientService::class),
			$this->createMock(ICacheFactory::class),
			new ProxyPolicy(),
		);
	}

	private function policy(): string {
		return PageController::contentSecurityPolicy()->buildPolicy();
	}

	public function testWorkerIsAllowedOnlyFromSelf(): void {
		$this->assertMatchesRegularExpression("/worker-src [^;]*'self'/", $this->policy());
	}

	public function testNeverAllowsEvalOrInlineScripts(): void {
		$policy = $this->policy();
		$this->assertStringNotContainsString("'unsafe-eval'", $policy, 'D7: o app não usa eval nem WASM');
		$this->assertDoesNotMatchRegularExpression("/script-src [^;]*'unsafe-inline'/", $policy);
		$this->assertDoesNotMatchRegularExpression("/script-src [^;]*'wasm-unsafe-eval'/", $policy);
	}

	public function testDoesNotOpenConnectionsToArbitraryHosts(): void {
		// O navegador só fala com o Nextcloud (mesma origem): o proxy PHP é quem chama o Vaultwarden.
		$this->assertDoesNotMatchRegularExpression('/connect-src [^;]*(\*|https?:)/', $this->policy());
	}

	/** @return array<string, array{?string, string, string}> */
	public static function emailSources(): array {
		return [
			'e-mail cadastrado no Nextcloud' => ['ana@exemplo.com', 'felps', 'ana@exemplo.com'],
			'o e-mail cadastrado vence o UID' => ['ana@exemplo.com', 'outra@exemplo.com', 'ana@exemplo.com'],
			'sem e-mail, UID em formato de e-mail' => [null, 'felps@exemplo.com', 'felps@exemplo.com'],
			'e-mail em branco, UID em formato de e-mail' => ['  ', 'felps@exemplo.com', 'felps@exemplo.com'],
			'sem e-mail e UID comum' => [null, 'felps', ''],
			'sem e-mail e UID que não é e-mail' => ['', 'felps@', ''],
		];
	}

	#[DataProvider('emailSources')]
	public function testProvidesLoginEmailAsInitialState(?string $nextcloudEmail, string $uid, string $expected): void {
		$user = $this->createMock(IUser::class);
		$user->method('getEMailAddress')->willReturn($nextcloudEmail);
		$user->method('getUID')->willReturn($uid);
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn($user);
		$initialState = $this->createMock(IInitialState::class);
		$initialState->expects($this->once())->method('provideInitialState')->with('login', ['email' => $expected]);

		(new PageController($this->createMock(IRequest::class), $session, $initialState, $this->disabledProvisioning($session)))->provideLoginState();
	}

	public function testInitialStateCarriesNoCredentials(): void {
		$user = $this->createMock(IUser::class);
		$user->method('getEMailAddress')->willReturn('ana@exemplo.com');
		$user->method('getUID')->willReturn('ana');
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn($user);
		$initialState = $this->createMock(IInitialState::class);
		$initialState->expects($this->once())->method('provideInitialState')
			->with('login', $this->callback(fn (array $state): bool => array_keys($state) === ['email']));

		(new PageController($this->createMock(IRequest::class), $session, $initialState, $this->disabledProvisioning($session)))->provideLoginState();
	}

	public function testWithoutSessionUserTheEmailIsEmpty(): void {
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn(null);
		$initialState = $this->createMock(IInitialState::class);
		$initialState->expects($this->once())->method('provideInitialState')->with('login', ['email' => '']);

		(new PageController($this->createMock(IRequest::class), $session, $initialState, $this->disabledProvisioning($session)))->provideLoginState();
	}

	public function testEnabledProvisioningProvidesTheModeToTheFrontend(): void {
		$user = $this->createMock(IUser::class);
		$user->method('isEnabled')->willReturn(true);
		$user->method('canChangeEmail')->willReturn(true); // user-editable email is not a managed identity
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn($user);
		$appConfig = $this->createMock(IAppConfig::class);
		$appConfig->method('getValueBool')->willReturn(true);
		$provisioning = new ProvisioningService(
			$appConfig,
			$this->createMock(IConfig::class),
			$session,
			$this->createMock(IClientService::class),
			$this->createMock(ICacheFactory::class),
			new ProxyPolicy(),
		);
		$initialState = $this->createMock(IInitialState::class);
		$initialState->expects($this->once())->method('provideInitialState')->with('login', ['email' => '', 'mode' => 'missing_email']);

		(new PageController($this->createMock(IRequest::class), $session, $initialState, $provisioning))->provideLoginState();
	}
}
