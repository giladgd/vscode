/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/// <reference lib="webworker" />

declare const self: ServiceWorkerGlobalScope;

// Pages cannot set COOP/COEP response headers. Apply them only to documents
// and workers in this preview so the TypeScript server can use SharedArrayBuffer.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
	const request = event.request;
	if (!request.url.startsWith(self.registration.scope) || !['document', 'iframe', 'worker', 'sharedworker'].includes(request.destination)) {
		return;
	}
	event.respondWith((async () => {
		const response = await fetch(request);
		const headers = new Headers(response.headers);
		headers.set('Cross-Origin-Opener-Policy', 'same-origin');
		headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
		return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
	})());
});
