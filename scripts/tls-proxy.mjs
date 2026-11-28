// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later
// Proxy descartável para o dev: o `bw` CLI recusa http:// na API. Escuta em 8443 com um certificado autoassinado
// (HTTPS) e repassa tudo para http://localhost:80 (o Vaultwarden, na mesma rede do container). Também escuta em
// 8222 em HTTP simples, porque a URL de download de anexos que o servidor devolve é a do DOMAIN do dev
// (http://localhost:8222) e o `bw` a segue literalmente.
// Uso: node tls-proxy.mjs chave.pem cert.pem
import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'

const [keyFile, certFile] = process.argv.slice(2)
const handler = (req, res) => {
	const up = http.request({ host: 'localhost', port: 80, method: req.method, path: req.url, headers: req.headers }, (r) => {
		res.writeHead(r.statusCode ?? 502, r.headers)
		r.pipe(res)
	})
	up.on('error', () => { res.writeHead(502); res.end() })
	req.pipe(up)
}
https.createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, handler).listen(8443, '127.0.0.1')
http.createServer(handler).listen(8222, '127.0.0.1')
