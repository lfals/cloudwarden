---
issue: 7
label: fase-1
depends: [4, 5, 6]
---
# 7. Fatia 1 ponta a ponta (PBKDF2, sem 2FA)

Config de admin (URL; `http` só com debug), `ProxyController` mínimo (prelogin/token/sync, `X-Cofre-Authorization`, allowlist por método+regex), CSP (`ContentSecurityPolicy`, `worker-src 'self'`), `kdf.ts`/`encString.ts`/`symmetric.ts` com test vectors, login com `deviceIdentifier` estável e tela de desbloqueio mostrando "N itens sincronizados". Fixtures: erro de versão e tipo 7.

**Critérios de aceite:** PHPUnit do proxy; teste de CSP; vetores passam; login real no Vaultwarden de dev.
