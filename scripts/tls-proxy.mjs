// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Proxy HTTPS descartável para o dev: o `bw` CLI recusa http://. Escuta em 8443 com um certificado
// autoassinado e repassa tudo para http://localhost:80 (o Vaultwarden, na mesma rede do container).
// Uso: node tls-proxy.mjs chave.pem cert.pem
import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'

const [keyFile, certFile] = process.argv.slice(2)
https.createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (req, res) => {
	const up = http.request({ host: 'localhost', port: 80, method: req.method, path: req.url, headers: req.headers }, (r) => {
		res.writeHead(r.statusCode ?? 502, r.headers)
		r.pipe(res)
	})
	up.on('error', () => { res.writeHead(502); res.end() })
	req.pipe(up)
}).listen(8443, '127.0.0.1')
