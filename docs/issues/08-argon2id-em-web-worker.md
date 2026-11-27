---
issue: 8
label: fase-1
depends: [7]
---
# 8. Argon2id em Web Worker

`@noble/hashes`, salt binário SHA-256(email), MiB→KiB, 0x13; piso e teto de KDF.

**Critérios de aceite:** Vetores Argon2id passam; teto rejeita parâmetros abusivos.
