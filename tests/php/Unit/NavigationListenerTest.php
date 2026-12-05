<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Listener\NavigationListener;
use OCA\Cloudwarden\Service\DisplayName;
use OCP\App\IAppManager;
use OCP\IAppConfig;
use OCP\IL10N;
use OCP\INavigationManager;
use OCP\IURLGenerator;
use OCP\IUser;
use OCP\IUserSession;
use OCP\Navigation\Events\LoadAdditionalEntriesEvent;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class NavigationListenerTest extends TestCase {
	#[DataProvider('cases')]
	public function testOnlyEnabledUsersSeeOneEntryWithStableIdAndResolvedName(bool $loggedIn, bool $enabled, string $storedName, string $expectedName): void {
		$user = $loggedIn ? $this->createMock(IUser::class) : null;
		$session = $this->createMock(IUserSession::class);
		$session->method('getUser')->willReturn($user);
		$apps = $this->createMock(IAppManager::class);
		$apps->expects($loggedIn ? $this->once() : $this->never())->method('isEnabledForUser')->with('cloudwarden', $user)->willReturn($enabled);
		$config = $this->createMock(IAppConfig::class);
		$config->method('getValueString')->willReturn($storedName);
		$l10n = $this->createMock(IL10N::class);
		$l10n->method('t')->willReturn('Cloudwarden');
		$urls = $this->createMock(IURLGenerator::class);
		$urls->method('linkToRoute')->with('cloudwarden.page.index')->willReturn('/apps/cloudwarden/');
		$urls->method('imagePath')->with('cloudwarden', 'app.svg')->willReturn('/apps/cloudwarden/img/app.svg');
		$navigation = $this->createMock(INavigationManager::class);
		if ($loggedIn && $enabled) {
			$navigation->expects($this->once())->method('add')->with([
				'id' => 'cloudwarden', 'app' => 'cloudwarden', 'order' => 100,
				'href' => '/apps/cloudwarden/', 'icon' => '/apps/cloudwarden/img/app.svg',
				'name' => $expectedName,
			]);
		} else {
			$navigation->expects($this->never())->method('add');
		}
		(new NavigationListener($navigation, $urls, $apps, $session, new DisplayName($config, $l10n)))->handle(new LoadAdditionalEntriesEvent());
	}

	public static function cases(): array {
		return [
			[true, true, 'Cofre de Senhas', 'Cofre de Senhas'],
			[true, true, '', 'Cloudwarden'],
			[true, false, 'Cofre de Senhas', ''],
			[false, true, 'Cofre de Senhas', ''],
		];
	}
}
