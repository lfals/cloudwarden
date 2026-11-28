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
		['name' => 'settings#setServerUrl', 'url' => '/settings/server-url', 'verb' => 'POST'],
	],
];
