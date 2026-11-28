#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Luis Amorim
# SPDX-License-Identifier: AGPL-3.0-or-later
# Gera build/cofre-<versão>.tar.gz pronto para instalar em custom_apps/ (sem fontes de dev, testes nem test-vectors).
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(grep -oE '<version>[^<]+' appinfo/info.xml | sed 's/<version>//')
npm run build
out="build/cofre"
rm -rf build && mkdir -p "$out"

cp -R appinfo lib templates img js css assets l10n LICENSES README.md REUSE.toml "$out/" 2>/dev/null || true
# O worker do Argon2id é emitido em assets/ pelo build e é obrigatório.
ls "$out"/assets/argon2.worker-*.js >/dev/null
rm -rf "$out"/assets/*.map "$out"/js/*.map "$out"/assets/icon.svg

tar -C build -czf "build/cofre-${version}.tar.gz" cofre
echo "build/cofre-${version}.tar.gz"
tar -tzf "build/cofre-${version}.tar.gz" | grep -vE 'test-vectors|tests/|dev/|node_modules|\.map$' >/dev/null
