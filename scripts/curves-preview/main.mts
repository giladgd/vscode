/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

declare global {
	var _VSCODE_FILE_ROOT: string;
}

// The relative base supports both a local directory and /vscode/ on Pages.
const loading = document.getElementById('loading')!;
const container = document.getElementById('workbench')!;
const version = new URL(import.meta.url).search;
const view = new URL(location.href).searchParams.get('view') ?? 'diff';

async function start() {
	if (!crossOriginIsolated && 'serviceWorker' in navigator && !sessionStorage.getItem('curves-isolation')) {
		try {
			await navigator.serviceWorker.register('./isolation.js');
			await navigator.serviceWorker.ready;
			sessionStorage.setItem('curves-isolation', '1');
			location.reload();
			return;
		} catch {
			// Syntax services are still available if workers are disabled.
		}
	}
	globalThis._VSCODE_FILE_ROOT = new URL('./out/', document.baseURI).href;
	const entry = './out/vs/workbench/workbench.web.main.internal';
	const style = document.createElement('link');
	style.rel = 'stylesheet';
	style.href = entry + '.css' + version;
	const styled = new Promise<void>((resolve, reject) => {
		style.onload = () => resolve();
		style.onerror = () => reject(new Error('Could not load the workbench stylesheet.'));
	});
	document.head.appendChild(style);

	const [workbench] = await Promise.all([
		import(entry + '.js' + version),
		styled
	]);
	const folderUri = await workbench.registerCurvesPreview(document.baseURI, view);
	workbench.create(container, {
		workspaceProvider: { workspace: { folderUri }, trusted: true, open: async () => false },
		defaultLayout: { views: [{ id: 'workbench.scm' }], force: true },
		configurationDefaults: {
			'diffEditor.experimental.curvedConnectors': true,
			'mergeEditor.experimental.curvedConnectors': true,
			'diffEditor.useInlineViewWhenSpaceIsLimited': false,
			'diffEditor.hideUnchangedRegions.enabled': true,
			'workbench.startupEditor': 'none',
			'workbench.tips.enabled': false,
			'workbench.secondarySideBar.defaultVisibility': 'hidden',
			'workbench.editor.empty.hint': 'hidden',
			'workbench.colorTheme': 'Default Dark Modern',
			'workbench.editor.restoreViewState': false,
			'workbench.editor.enablePreview': false,
			'editor.minimap.enabled': false,
			'editor.stickyScroll.enabled': false,
			'editor.renderLineHighlight': 'none',
			'editor.fontSize': 13,
			'editor.lineHeight': 20,
			'editor.wordWrap': 'on',
			'editor.tabSize': 2,
			'editor.detectIndentation': false,
			'diffEditor.wordWrap': 'on',
			'typescript.disableAutomaticTypeAcquisition': true,
			'typescript.tsserver.web.typeAcquisition.enabled': false,
			'editor.smoothScrolling': true,
			'editor.occurrencesHighlight': 'off',
			'editor.lightbulb.enabled': 'off',
			'chat.disableAIFeatures': true,
			'telemetry.telemetryLevel': 'off',
			'extensions.autoUpdate': false,
			'extensions.autoCheckUpdates': false,
			'files.hotExit': 'off',
			'window.title': '${activeEditorShort} — Curved Editors · Code OSS',
			'security.workspace.trust.enabled': false
		},
		productConfiguration: {
			nameShort: 'Code OSS', nameLong: 'Code OSS · Curved Editors', enableTelemetry: false,
			reportIssueUrl: 'https://github.com/giladgd/vscode/issues'
		}
	});
	await workbench.commands.executeCommand('workbench.action.focusActiveEditorGroup');
	loading.remove();
}

start().catch(error => {
	console.error(error);
	loading.textContent = 'Could not open the preview. ' + error.message;
});
