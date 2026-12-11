<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Controller\SettingsController;
use OCA\Cloudwarden\Service\DisplayName;
use OCP\IL10N;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IRequest;
use OCP\IUser;
use OCP\IUserSession;
use Psr\Log\LoggerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

final class SettingsControllerTest extends TestCase {
	private IAppConfig&MockObject $appConfig;
	private LoggerInterface&MockObject $logger;
	private string $current = '';
	private bool $debug = false;

	private function controller(): SettingsController {
		$this->appConfig = $this->createMock(IAppConfig::class);
		$this->appConfig->method('getValueString')->willReturnCallback(fn () => $this->current);
		$this->logger = $this->createMock(LoggerInterface::class);
		$user = $this->createMock(IUser::class);
		$user->method('getUID')->willReturn('admin');
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn($user);
		$config = $this->createMock(IConfig::class);
		$config->method('getSystemValueBool')->willReturnCallback(fn () => $this->debug);
		$l = $this->createMock(\OCP\IL10N::class);
		$l->method('t')->willReturnArgument(0);
		return new SettingsController($this->createMock(IRequest::class), $this->appConfig, $config, new ProxyPolicy(), $this->logger, $session, $l, new DisplayName($this->appConfig, $l));
	}

	public function testSavesNormalizedHttpsUrl(): void {
		$c = $this->controller();
		$this->appConfig->expects($this->once())->method('setValueString')->with('cloudwarden', 'server_url', 'https://vault.ts.net');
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
		$this->appConfig->expects($this->once())->method('setValueString')->with('cloudwarden', 'server_url', 'http://vw-dev:80');
		$this->assertSame(200, $c->setServerUrl('http://vw-dev:80')->getStatus());
	}

	public function testEmptyClearsTheSetting(): void {
		$c = $this->controller();
		$this->appConfig->expects($this->once())->method('deleteKey')->with('cloudwarden', 'server_url');
		$this->assertSame(['serverUrl' => ''], $c->setServerUrl('   ')->getData());
	}

	public function testSettingRequiresAdminAndPasswordConfirmation(): void {
		$method = new \ReflectionMethod(SettingsController::class, 'setServerUrl');
		$names = array_map(fn (\ReflectionAttribute $a) => $a->getName(), $method->getAttributes());
		$this->assertContains(\OCP\AppFramework\Http\Attribute\PasswordConfirmationRequired::class, $names);
		$this->assertNotContains(\OCP\AppFramework\Http\Attribute\NoAdminRequired::class, $names, 'sem NoAdminRequired o Nextcloud exige administrador');
		$this->assertSame([], (new \ReflectionClass(SettingsController::class))->getAttributes(\OCP\AppFramework\Http\Attribute\NoAdminRequired::class));
	}

	public function testChangeIsAuditedWithOldAndNewUrl(): void {
		$this->current = 'https://antigo.ts.net';
		$c = $this->controller();
		$this->logger->expects($this->once())->method('warning')->with(
			$this->stringContains('server URL'),
			$this->callback(fn (array $ctx) => $ctx['user'] === 'admin' && $ctx['old'] === 'https://antigo.ts.net' && $ctx['new'] === 'https://novo.ts.net'),
		);
		$c->setServerUrl('https://novo.ts.net');
	}

	public function testRejectedChangeIsNotAudited(): void {
		$c = $this->controller();
		$this->logger->expects($this->never())->method('warning');
		$c->setServerUrl('ftp://x');
	}

	public function testRequiresPasswordConfirmation(): void {
		// Uma sessão de admin sequestrada não pode redirecionar o hash de autenticação sem a senha.
		$m = new \ReflectionMethod(SettingsController::class, 'setServerUrl');
		$names = array_map(fn ($a) => $a->getName(), $m->getAttributes());
		$this->assertContains('OCP\\AppFramework\\Http\\Attribute\\PasswordConfirmationRequired', $names);
	}

	public function testActionIsAdminOnly(): void {
		// Sem #[NoAdminRequired]: o AppFramework recusa quem não é administrador.
		$m = new \ReflectionMethod(SettingsController::class, 'setServerUrl');
		$names = array_map(fn ($a) => $a->getName(), $m->getAttributes());
		$this->assertNotContains('OCP\\AppFramework\\Http\\Attribute\\NoAdminRequired', $names);
		$this->assertNotContains('OCP\\AppFramework\\Http\\Attribute\\PublicPage', $names);
		$this->assertNotContains('OCP\\AppFramework\\Http\\Attribute\\NoCSRFRequired', $names); // CSRF sempre ativo
	}
	public function testSavesCustomNameAsPlainText(): void {
		$c = $this->controller();
		$this->appConfig->expects($this->once())->method('setValueString')->with('cloudwarden', 'display_name', 'Cofre de senhas & chaves');
		$this->assertSame(['displayName' => 'Cofre de senhas & chaves'], $c->setDisplayName('  Cofre de senhas & chaves  ')->getData());
	}

	public function testClearsCustomName(): void {
		$c = $this->controller();
		$this->appConfig->expects($this->once())->method('deleteKey')->with('cloudwarden', 'display_name');
		$this->assertSame(['displayName' => ''], $c->setDisplayName('   ')->getData());
	}

	public function testInvalidCustomNameNeverChangesConfiguration(): void {
		$c = $this->controller();
		$this->appConfig->expects($this->never())->method('setValueString');
		$this->appConfig->expects($this->never())->method('deleteKey');
		$this->assertSame(400, $c->setDisplayName('<script>')->getStatus());
		$this->assertSame(400, $c->setDisplayName(str_repeat('a', 81))->getStatus());
	}

	public function testCustomNameRequiresAdminPasswordConfirmationAndCsrf(): void {
		$names = array_map(fn ($a) => $a->getName(), (new \ReflectionMethod(SettingsController::class, 'setDisplayName'))->getAttributes());
		$this->assertContains(\OCP\AppFramework\Http\Attribute\PasswordConfirmationRequired::class, $names);
		$this->assertNotContains(\OCP\AppFramework\Http\Attribute\NoAdminRequired::class, $names);
		$this->assertNotContains(\OCP\AppFramework\Http\Attribute\PublicPage::class, $names);
		$this->assertNotContains(\OCP\AppFramework\Http\Attribute\NoCSRFRequired::class, $names);
	}

	public function testTurnsQuickUnlockOffAndOn(): void {
		$c = $this->controller();
		$saved = [];
		$this->appConfig->method('setValueBool')->willReturnCallback(function (string $app, string $key, bool $value) use (&$saved): bool {
			$saved[] = [$app, $key, $value];
			return true;
		});
		$this->assertSame(['enabled' => false], $c->setQuickUnlock(false)->getData());
		$this->assertSame(['enabled' => true], $c->setQuickUnlock(true)->getData());
		$this->assertSame([['cloudwarden', 'quick_unlock', false], ['cloudwarden', 'quick_unlock', true]], $saved);
	}

	public function testQuickUnlockSettingRequiresAdminPasswordConfirmationAndCsrf(): void {
		$names = array_map(fn ($a) => $a->getName(), (new \ReflectionMethod(SettingsController::class, 'setQuickUnlock'))->getAttributes());
		$this->assertContains(\OCP\AppFramework\Http\Attribute\PasswordConfirmationRequired::class, $names);
		$this->assertNotContains(\OCP\AppFramework\Http\Attribute\NoAdminRequired::class, $names);
		$this->assertNotContains(\OCP\AppFramework\Http\Attribute\PublicPage::class, $names);
		$this->assertNotContains(\OCP\AppFramework\Http\Attribute\NoCSRFRequired::class, $names);
	}

}
