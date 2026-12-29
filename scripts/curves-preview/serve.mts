/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../../.build/curves-preview');
const types: Record<string, string> = {
	'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
	'.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
	'.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.png': 'image/png'
};

// Match GitHub Pages' project subpath, without custom isolation headers.
export function serve(port = 0) {
	return createServer(async (request, response) => {
		try {
			const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
			if (!path.startsWith('/vscode/')) { throw new Error(); }
			const file = resolve(root, path.slice('/vscode/'.length) || 'index.html');
			if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) { throw new Error(); }
			response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
			createReadStream(file).on('error', () => response.destroy()).pipe(response);
		} catch {
			response.writeHead(404).end();
		}
	}).listen(port, '127.0.0.1');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const port = Number(process.argv[2] ?? 8080);
	serve(port).once('listening', () => console.log(`http://127.0.0.1:${port}/vscode/`));
}
