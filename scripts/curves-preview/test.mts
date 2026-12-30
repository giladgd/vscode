/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium, expect, type Locator } from 'playwright/test';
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
	page.on('console', message => {
		if (message.type() === 'error' && message.text().includes('Model is disposed')) {
			failures.push(message.text());
		}
	});
	page.on('response', response => {
		if (response.url().startsWith(url) && response.status() >= 400) {
			failures.push(response.url() + ' ' + response.status());
		}
	});
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	const rows = page.locator('.sidebar .monaco-list-row');
	const rates = rows.filter({ hasText: 'rates.ts' });
	const editor = page.locator('.monaco-diff-editor');
	const band = editor.locator('.curved-connectors path.modify').first();
	await band.waitFor();
	// The workbench theme and the editor each contribute styles at the join.
	assert.equal(await editor.locator(':scope > .editor.modified').evaluate(node => getComputedStyle(node).borderLeftWidth), '0px');
	assert.equal(await editor.locator('.original .line-modify').first().evaluate(node => getComputedStyle(node).backgroundColor),
		await editor.locator('.modified .line-modify').first().evaluate(node => getComputedStyle(node).backgroundColor));
	assert.equal(await editor.locator('.original .diff-insert-boundary').first().evaluate(node => node.getBoundingClientRect().height), 2);
	assert.equal(await editor.locator('.modified .diff-delete-boundary').first().evaluate(node => node.getBoundingClientRect().height), 2);
	assert.equal(await band.evaluate(node => getComputedStyle(node).stroke), 'none');
	const edges = editor.locator('.curved-connectors .connector-edges');
	await edges.first().waitFor({ state: 'attached' });
	assert.ok(await edges.evaluateAll(nodes => nodes.every(node => getComputedStyle(node).stroke !== 'none' && !/[VZ]/.test(node.getAttribute('d')!))));

	async function dragGutter(gutter: Locator, dx: number) {
		const sash = gutter.locator(':scope > .monaco-sash');
		await sash.waitFor();
		const bounds = (await gutter.boundingBox())!;
		assert.equal((await sash.boundingBox())!.width, bounds.width);
		const x = bounds.x + bounds.width / 2;
		const y = bounds.y + 12;
		await page.mouse.move(x, y);
		assert.equal(await sash.evaluate(el => getComputedStyle(el, '::before').display), 'none');
		await page.mouse.down();
		await page.mouse.move(x + dx, y, { steps: 6 });
		await page.mouse.up();
		await expect.poll(async () => Math.abs((await gutter.boundingBox())!.x - bounds.x - dx)).toBeLessThan(2);
	}
	await dragGutter(editor.locator('.curved-connectors'), 40);
	const original = editor.locator('.editor.original');
	// Refolding uses the action column. No extra glyph column is needed.
	async function checkGutter(pane: Locator, scrollbarOnLeft: boolean) {
		const viewport = (await pane.locator('.overflow-guard').first().boundingBox())!;
		if (scrollbarOnLeft) {
			const bar = (await pane.locator('.editor-scrollable > .scrollbar.vertical').first().boundingBox())!;
			assert.equal(bar.x, viewport.x);
			assert.equal((await pane.locator('.editor-scrollable').first().boundingBox())!.x - bar.x - bar.width, 6);
		} else {
			assert.equal((await pane.locator('.line-numbers').first().boundingBox())!.x, viewport.x);
		}
	}
	await checkGutter(original, true);
	await checkGutter(editor.locator('.editor.modified'), false);
	for (const label of ['Revert Block', 'Stage Block']) {
		const button = editor.getByRole('button', { name: label, exact: true }).first();
		await button.hover();
		assert.ok(await button.evaluate(node => parseFloat(getComputedStyle(node).borderRadius) > 0 &&
			getComputedStyle(node.parentElement!).backgroundColor === 'rgba(0, 0, 0, 0)'));
	}
	assert.equal(await page.evaluate(() => window.crossOriginIsolated), true);
	assert.equal(await rates.count(), 1);
	assert.equal(await rows.filter({ hasText: /checkout.ts|dispatch.ts/ }).count(), 2);

	const menu = page.locator('.part.editor .editor-actions [aria-label^="More Actions"]').first();
	const align = page.locator('.monaco-menu .action-menu-item').filter({ hasText: 'Align Changes in Side-by-Side Diff' });
	const sync = page.locator('.monaco-menu .action-menu-item').filter({ hasText: 'Synchronize Scrolling' });
	// Menu items capture the configuration when opened. A settings write can still
	// be pending when the previous menu closes, especially on a slow runner.
	async function openMenu(synchronized: boolean) {
		await expect.poll(async () => {
			if (await sync.isVisible()) {
				await page.keyboard.press('Escape');
			}
			await menu.click();
			return sync.getAttribute('aria-checked');
		}).toBe(String(synchronized));
	}

	await openMenu(true);
	assert.equal(await align.getAttribute('aria-checked'), 'false');
	await sync.click();
	await openMenu(false);
	await align.click();
	await band.waitFor({ state: 'detached' });
	await openMenu(true);
	assert.equal(await sync.getAttribute('aria-disabled'), 'true');
	await align.click();
	await band.waitFor();
	await openMenu(false);
	await sync.click();

	await editor.locator('[aria-label="Stage Block"]').first().click();
	await rates.nth(1).waitFor();
	await rates.first().hover();
	await rates.first().locator('[aria-label="Unstage Changes"]').click();
	await rates.nth(1).waitFor({ state: 'detached' });
	await rows.filter({ hasText: 'tracking.ts' }).click();
	const hidden = editor.locator('.editor.modified').getByText('84 hidden lines', { exact: true });
	const unfold = original.locator('.diff-hidden-lines .center').filter({ hasText: '84 hidden lines' }).locator('.default-control');
	const number = (await original.locator('.line-numbers').first().boundingBox())!;
	const icon = (await unfold.boundingBox())!;
	assert.ok(Math.abs((number.x + number.width / 2) - (icon.x + icon.width / 2)) < 1);
	const collapsed = editor.locator('.curved-connectors .collapsed-region');
	await collapsed.waitFor();
	const before = await collapsed.getAttribute('d');
	await unfold.press('Enter');
	await expect.poll(() => collapsed.evaluateAll(paths => paths[0]?.getAttribute('d'))).not.toBe(before);
	await hidden.waitFor({ state: 'hidden' });
	await editor.locator('.editor.modified .view-line').filter({ hasText: 'Collected from the sender' }).first().waitFor();

	await rows.filter({ hasText: 'checkout.ts' }).click();
	const merge = page.locator('.merge-editor');
	const result = merge.locator('.code-view.result');
	await result.getByText('5 Conflicts Remaining').waitFor();
	await result.getByText('2 Changes', { exact: true }).waitFor();
	await merge.locator('.curved-connectors .merge-change').first().waitFor();
	assert.equal(await merge.locator('.monaco-split-view2.horizontal.separator-border').count(), 0);
	assert.ok(await merge.locator('.curved-connectors .merge-change').evaluateAll(paths => paths.every(path => getComputedStyle(path).stroke === 'none')));
	const gutters = merge.locator('.curved-connectors');
	const left = merge.locator('.code-view.input.left-input');
	const right = merge.locator('.code-view.input:not(.left-input)');
	const wand = result.locator('.codicon-wand[aria-label="Resolve"]').first();
	await wand.waitFor();

	async function checkMargin(pane: Locator, numbersOnRight: boolean, actions = pane.locator('.merge-connector-margin .unresolved').first()) {
		const number = (await pane.locator('.line-numbers').first().boundingBox())!;
		const divider = (await pane.locator('.connector-divider').first().boundingBox())!;
		const bar = (await actions.boundingBox())!;
		if (numbersOnRight) {
			assert.ok(divider.x + divider.width <= bar.x && bar.x + bar.width <= number.x);
		} else {
			assert.ok(number.x + number.width <= bar.x && bar.x + bar.width <= divider.x);
		}
	}
	await checkGutter(left, true);
	await checkGutter(result, false);
	await checkGutter(right, false);
	for (const pane of [left, right]) {
		const accept = pane.getByRole('button', { name: 'Accept Non-Conflicting' });
		await expect(accept).toBeVisible();
		assert.equal(await accept.evaluate(node => getComputedStyle(node, '::after').content), 'none');
	}
	await checkMargin(left, true);
	await checkMargin(right, false);
	await checkMargin(result, false, wand);
	await wand.click();
	await result.getByText('4 Conflicts Remaining').waitFor();
	await result.locator('.view-line').filter({ hasText: /if\s*\(order\.member\)/ }).first().waitFor();
	await result.locator('.view-line').filter({ hasText: /return\s+295;/ }).first().waitFor();
	await page.keyboard.press('ControlOrMeta+z');
	await result.getByText('5 Conflicts Remaining').waitFor();
	const resolveAll = result.locator('[aria-label="Resolve Simple Conflicts"]');
	await resolveAll.click();
	await result.getByText('3 Conflicts Remaining').waitFor();
	await expect(resolveAll).toHaveAttribute('aria-disabled', 'true');
	await page.keyboard.press('ControlOrMeta+z');
	await result.getByText('5 Conflicts Remaining').waitFor();

	await left.locator('[aria-label="Accept Non-Conflicting"]').click();
	await result.getByText('1 Change', { exact: true }).waitFor();
	await right.locator('[aria-label="Accept Non-Conflicting"]').click();
	await result.getByText('1 Change', { exact: true }).waitFor({ state: 'hidden' });
	await result.getByText('5 Conflicts Remaining').waitFor();

	// The first choice only settles that input. The other can be ignored or
	// appended in click order, even for a conflict the wand could resolve.
	await right.locator('[aria-label="Accept from Right"]').first().click();
	const append = left.locator('[aria-label="Append from Left"]').first();
	await expect(append).toBeEnabled();
	await result.getByText('5 Conflicts Remaining').waitFor();
	const dotted = merge.locator('.merge-change.conflicting.handled + .connector-edges');
	await expect(dotted).toHaveCount(1);
	await expect(dotted).toHaveCSS('stroke-linecap', 'butt');
	await expect(dotted).toHaveCSS('stroke-width', '2px');
	await expect(dotted).toHaveCSS('stroke-dasharray', '2px');
	await append.click();
	await result.getByText('4 Conflicts Remaining').waitFor();
	await expect(dotted).toHaveCount(2);
	const resolved = result.locator('.merge-editor-block.conflicting.handled').first();
	await expect(resolved).toHaveCSS('border-top-style', 'dotted');
	await expect(resolved).toHaveCSS('border-top-width', '2px');
	await expect(resolved).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	await expect.poll(() => result.locator('.view-lines').first().innerText()).toMatch(/return\s+295;[\s\S]+if\s*\(order\.member\)[\s\S]+return\s+250;/);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(append).toBeEnabled();
	await left.locator('[aria-label="Ignore This Change"]').first().click();
	await result.getByText('4 Conflicts Remaining').waitFor();
	await expect(result.locator('.view-line').filter({ hasText: /if\s*\(order\.member\)/ })).toHaveCount(0);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(append).toBeEnabled();
	await page.keyboard.press('ControlOrMeta+z');
	await wand.waitFor();

	const originalLayout = page.locator('.monaco-menu .action-menu-item').filter({ hasText: 'Use Original Merge Editor Layout' });
	await menu.click();
	await expect(originalLayout).toHaveAttribute('aria-checked', 'false');
	await originalLayout.click();
	await expect(gutters).toHaveCount(0);
	await expect(merge.locator('.merge-connector-margin')).toHaveCount(0);
	await result.getByText('5 Conflicts Remaining').waitFor();
	await menu.click();
	await expect(originalLayout).toHaveAttribute('aria-checked', 'true');
	await originalLayout.click();
	await expect(gutters).toHaveCount(2);
	await wand.waitFor();

	// Completing the merge should leave the index untouched until explicitly staged.
	await page.keyboard.press('F1');
	const acceptAll = 'Merge Editor: Accept All Changes from Left';
	await page.locator('.quick-input-widget input').first().fill('>' + acceptAll);
	await page.locator('.quick-input-list .monaco-list-row').filter({ hasText: acceptAll }).first().click();
	await left.locator('[aria-label="Accept from Left"]').first().waitFor({ state: 'detached' });
	await result.getByText('5 Conflicts Remaining').waitFor();
	await right.locator('[aria-label="Accept All Changes from Right"]').click();
	await result.getByText('0 Conflicts Remaining').waitFor();
	const complete = result.getByRole('button', { name: /^Complete Merge/ });
	await expect(complete).toBeVisible();
	await expect(complete.locator('..')).not.toHaveAttribute('custom-hover', 'true');
	await complete.click();
	await result.waitFor({ state: 'hidden' });
	const conflicts = rows.filter({ hasText: /Merge Changes\s*2/ });
	await conflicts.waitFor();
	const checkout = rows.filter({ hasText: 'checkout.ts' });
	await checkout.hover();
	await checkout.locator('[aria-label="Stage Changes"]').click();
	await rows.filter({ hasText: /Staged Changes\s*2/ }).waitFor();
	await rows.filter({ hasText: 'dispatch.ts' }).click();
	await result.getByText('3 Conflicts Remaining').waitFor();
	// Deleting defaultLimit leaves one real blank line on the left.
	const blank = left.locator('.merge-editor-block.conflicting').nth(2);
	// The folding pass can replace the first line while the file is opening.
	const firstLine = left.locator('.view-line').first();
	await expect.poll(async () => {
		const [line, block] = await Promise.all([firstLine.boundingBox(), blank.boundingBox()]);
		return line && line.height > 0 && block?.height === line.height;
	}, { message: 'The blank conflict should be exactly one rendered line tall' }).toBe(true);
	await dragGutter(gutters.first(), 40);
	await dragGutter(gutters.last(), -40);
	const fold = merge.locator('.diff-hidden-lines .center').filter({ hasText: '49 hidden lines' });
	await expect(fold).toHaveCount(3);
	await expect(merge.locator('.curved-connectors .collapsed-region')).toHaveCount(2);
	assert.equal((await fold.first().boundingBox())!.height, 24);
	await result.locator('.diff-hidden-lines .center').filter({ hasText: '49 hidden lines' }).locator('.default-control').press('Space');
	await expect(fold).toHaveCount(0);
	await expect(merge.locator('.fold-unchanged')).toHaveCount(3);
	await right.locator('.fold-unchanged').click();
	await expect(fold).toHaveCount(3);

	// A saved result cannot by itself distinguish a pending side from an
	// ignored one. Reopen the editor with one of each before resetting.
	await left.locator('[aria-label="Ignore This Change"]').first().click();
	await result.getByText('1 Change', { exact: true }).waitFor();
	await right.locator('[aria-label="Accept from Right"]').first().click();
	// Wait for the result diff to settle before saving its review state.
	await expect(append).toBeEnabled();
	await page.keyboard.press('ControlOrMeta+s');
	const tab = page.locator('.tabs-container .tab').filter({ hasText: 'dispatch.ts' });
	await expect(tab).not.toHaveClass(/\bdirty\b/);
	// A review started with connectors must survive closing in the original layout.
	await menu.click();
	await originalLayout.click();
	await expect(gutters).toHaveCount(0);
	await tab.hover();
	await tab.locator('.tab-actions .action-label').first().click();
	await page.locator('.monaco-dialog-box').getByText('Close with Conflicts', { exact: true }).click();
	await tab.waitFor({ state: 'hidden' });
	await rows.filter({ hasText: 'dispatch.ts' }).click();
	await result.waitFor();
	await menu.click();
	await expect(originalLayout).toHaveAttribute('aria-checked', 'true');
	await originalLayout.click();
	await expect(gutters).toHaveCount(2);
	await result.getByText('3 Conflicts Remaining').waitFor();
	await result.getByText('1 Change', { exact: true }).waitFor();
	await expect(append).toBeEnabled();

	await page.locator('.statusbar-item').filter({ hasText: 'Reset Demo' }).click();
	await page.locator('.monaco-dialog-box .dialog-buttons .monaco-button').filter({ hasText: 'Reset Demo' }).click();
	await conflicts.waitFor();
	await rows.filter({ hasText: /Staged Changes\s*1/ }).waitFor();
	await band.waitFor();
	assert.deepEqual(failures, []);
	console.log('Verified the native workbench, gutter resizing, action placement, append, ignore, dotted edges, single and bulk resolve, layout switching, hunk actions, menus, partial staging, synchronized folding, merge, undo, reopen, explicit staging and reset.');
} catch (error) {
	if (process.env.GITHUB_ACTIONS) {
		const details = error instanceof Error ? error.stack ?? error.message : String(error);
		console.error('::error file=scripts/curves-preview/test.mts::' + details.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A'));
	}
	throw error;
} finally {
	await browser.close();
	server?.close();
}
