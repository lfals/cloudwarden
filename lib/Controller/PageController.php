<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Controller;

use OCA\Cloudwarden\AppInfo\Application;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IRequest;
use OCP\Util;

class PageController extends Controller {
	public function __construct(IRequest $request) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function index(): TemplateResponse {
		Util::addScript(Application::APP_ID, 'cloudwarden-main');
		Util::addStyle(Application::APP_ID, 'cloudwarden-main');
		$response = new TemplateResponse(Application::APP_ID, 'main');

		$response->setContentSecurityPolicy(self::contentSecurityPolicy());
		return $response;
	}

	/** CSP estrito: sem unsafe-eval; worker do KDF só em 'self' (D7/D23). Separado para ser testado sem o servidor. */
	public static function contentSecurityPolicy(): ContentSecurityPolicy {
		$csp = new ContentSecurityPolicy();
		$csp->addAllowedWorkerSrcDomain("'self'");
		return $csp;
	}
}
