#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Gera build/cloudwarden-<versão>.tar.gz pronto para instalar em custom_apps/ (sem fontes de dev, testes nem test-vectors).
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(grep -oE '<version>[^<]+' appinfo/info.xml | sed 's/<version>//')
npm run build
out="build/cloudwarden"
rm -rf build && mkdir -p "$out"

cp -R appinfo CHANGELOG.md lib templates img js css assets l10n LICENSES README.md REUSE.toml "$out/" 2>/dev/null || true
# O worker do Argon2id é emitido em assets/ pelo build e é obrigatório.
ls "$out"/assets/argon2.worker-*.js >/dev/null
rm -rf "$out"/assets/*.map "$out"/js/*.map "$out"/assets/icon.svg

# No macOS o tar grava metadados (._*) e xattrs no pacote; eles viram lixo dentro do Nextcloud.
COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata -C build -czf "build/cloudwarden-${version}.tar.gz" cloudwarden 2>/dev/null \
	|| COPYFILE_DISABLE=1 tar -C build -czf "build/cloudwarden-${version}.tar.gz" cloudwarden
echo "build/cloudwarden-${version}.tar.gz"
# O pacote não pode conter arquivos de metadados do macOS.
! tar -tzf "build/cloudwarden-${version}.tar.gz" | grep -qE '(^|/)\._'
tar -tzf "build/cloudwarden-${version}.tar.gz" | grep -vE 'test-vectors|tests/|dev/|node_modules|\.map$' >/dev/null
