<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Listener;

use OCA\Cloudwarden\AppInfo\Application;
use OCA\Cloudwarden\Service\DisplayName;
use OCP\App\IAppManager;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\INavigationManager;
use OCP\IURLGenerator;
use OCP\IUserSession;
use OCP\Navigation\Events\LoadAdditionalEntriesEvent;

/** @implements IEventListener<LoadAdditionalEntriesEvent> */
final class NavigationListener implements IEventListener {
	public function __construct(
		private INavigationManager $navigation,
		private IURLGenerator $urls,
		private IAppManager $apps,
		private IUserSession $session,
		private DisplayName $displayName,
	) {
	}

	#[\Override]
	public function handle(Event $event): void {
		if (!$event instanceof LoadAdditionalEntriesEvent) {
			return;
		}
		$user = $this->session->getUser();
		if ($user === null || !$this->apps->isEnabledForUser(Application::APP_ID, $user)) {
			return;
		}
		// Keep the same ID, order, route, app and icon as the previous XML entry.
		$this->navigation->add([
			'id' => Application::APP_ID,
			'app' => Application::APP_ID,
			'order' => 100,
			'href' => $this->urls->linkToRoute('cloudwarden.page.index'),
			'icon' => $this->urls->imagePath(Application::APP_ID, 'app.svg'),
			'name' => $this->displayName->get(),
		]);
	}
}
