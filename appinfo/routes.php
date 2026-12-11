<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

return [
	'routes' => [
		['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],
		['name' => 'proxy#forwardGet', 'url' => '/proxy/{path}', 'verb' => 'GET', 'requirements' => ['path' => '.+']],
		['name' => 'proxy#forward', 'url' => '/proxy/{path}', 'verb' => 'POST', 'requirements' => ['path' => '.+']],
		['name' => 'proxy#forwardPut', 'url' => '/proxy/{path}', 'verb' => 'PUT', 'requirements' => ['path' => '.+']],
		['name' => 'proxy#forwardDelete', 'url' => '/proxy/{path}', 'verb' => 'DELETE', 'requirements' => ['path' => '.+']],
		['name' => 'sso#configure', 'url' => '/settings/authentication-mode', 'verb' => 'POST'],
		['name' => 'sso#initialize', 'url' => '/sso/initialize', 'verb' => 'POST'],
		['name' => 'provisioning#start', 'url' => '/provisioning/start', 'verb' => 'POST'],
		['name' => 'provisioning#finish', 'url' => '/provisioning/finish', 'verb' => 'POST'],
		['name' => 'settings#setQuickUnlock', 'url' => '/settings/quick-unlock', 'verb' => 'POST'],
		['name' => 'settings#setDisplayName', 'url' => '/settings/display-name', 'verb' => 'POST'],
		['name' => 'settings#setServerUrl', 'url' => '/settings/server-url', 'verb' => 'POST'],
	],
];
