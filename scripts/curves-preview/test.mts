/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { serve } from './serve.mts';

const server = process.argv[2] ? undefined : serve();
if (server) { await once(server, 'listening'); }
const address = server?.address();
const url = address && typeof address === 'object' ? `http://127.0.0.1:${address.port}/vscode/` : process.argv[2];
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
	const failures: string[] = [];
	page.on('pageerror', error => failures.push(error.message));
	page.on('response', response => {
		if (response.url().startsWith(url) && response.status() >= 400) {
			failures.push(response.url() + ' ' + response.status());
		}
	});
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	const rows = page.locator('.sidebar .monaco-list-row');
	const rates = rows.filter({ hasText: 'rates.ts' });
	const editor = page.locator('.monaco-diff-editor');
	const band = editor.locator('.curved-connectors path').first();
	await band.waitFor();
	assert.equal(await page.evaluate(() => window.crossOriginIsolated), true);
	assert.equal(await rates.count(), 1);
	assert.equal(await rows.filter({ hasText: /checkout.ts|dispatch.ts/ }).count(), 2);

	const menu = page.locator('.part.editor .editor-actions [aria-label^="More Actions"]').first();
	const align = page.locator('.monaco-menu .action-menu-item').filter({ hasText: 'Align Changes in Side-by-Side Diff' });
	const sync = page.locator('.monaco-menu .action-menu-item').filter({ hasText: 'Synchronize Scrolling' });
	await menu.click();
	assert.equal(await sync.getAttribute('aria-checked'), 'true');
	assert.equal(await align.getAttribute('aria-checked'), 'false');
	await sync.click();
	await menu.click();
	assert.equal(await sync.getAttribute('aria-checked'), 'false');
	await align.click();
	await band.waitFor({ state: 'detached' });
	await menu.click();
	assert.equal(await sync.getAttribute('aria-checked'), 'true');
	assert.equal(await sync.getAttribute('aria-disabled'), 'true');
	await align.click();
	await band.waitFor();
	await menu.click();
	assert.equal(await sync.getAttribute('aria-checked'), 'false');
	await sync.click();

	await editor.locator('[aria-label="Stage Block"]').first().click();
	await rates.nth(1).waitFor();
	await rates.first().hover();
	await rates.first().locator('[aria-label="Unstage Changes"]').click();
	await rates.nth(1).waitFor({ state: 'detached' });
	await rows.filter({ hasText: 'tracking.ts' }).click();
	const hidden = editor.locator('.editor.modified').getByText('84 hidden lines', { exact: true });
	await hidden.dblclick();
	await hidden.waitFor({ state: 'hidden' });
	await editor.locator('.editor.modified .view-line').filter({ hasText: 'Collected from the sender' }).first().waitFor();

	await rows.filter({ hasText: 'checkout.ts' }).click();
	const merge = page.locator('.merge-editor');
	const result = merge.locator('.code-view.result');
	await result.getByText('5 Conflicts Remaining').waitFor();
	await merge.locator('[aria-label="Accept from Left"]').first().click();
	await result.getByText('4 Conflicts Remaining').waitFor();
	await page.keyboard.press('ControlOrMeta+z');
	await result.getByText('5 Conflicts Remaining').waitFor();
	await merge.getByText('Complete Merge', { exact: false }).first().waitFor();
	assert.deepEqual(failures, []);
	console.log('Verified the native workbench, menus, partial staging, folding, merge and undo.');
} finally {
	await browser.close();
	server?.close();
}
