/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { mainWindow } from '../../../../base/browser/window.js';

export interface PreviewFile {
	path: string;
	head: string;
	index: string;
	content: string;
	resolved?: boolean;
	conflict?: { base: string; current: string; incoming: string };
}

export interface PreviewGit {
	readonly files: PreviewFile[];
	readonly current: string;
	readonly incoming: string;
	status(): { file: PreviewFile; staged: boolean; modified: boolean; conflict: boolean }[];
	write(file: PreviewFile, content: string): void;
	stage(file: PreviewFile, content: string): void;
	reset(): void;
}

interface GitModule {
	FS: {
		mkdir(path: string): void;
		mkdirTree(path: string): void;
		chdir(path: string): void;
		readFile(path: string): Uint8Array;
		writeFile(path: string, data: string | Uint8Array): void;
	};
	callMain(args: string[]): number;
}

interface GitFixture {
	objects: Record<string, string>;
	current: string;
	incoming: string;
	files: PreviewFile[];
}

type SavedFiles = Record<string, Pick<PreviewFile, 'content' | 'index' | 'resolved'>>;


// libgit2 runs against the generated repository in Emscripten's in-memory
// filesystem. No server, GitHub token or access to the visitor's disk.
export async function loadRepository(base: string): Promise<PreviewGit> {
	const output: string[] = [];
	const print = (line: string) => output.push(line);
	const moduleUrl = new URL('./git/lg2.js', base).href;
	const [git, fixture]: [GitModule, GitFixture] = await Promise.all([
		import(/* webpackIgnore: true */ moduleUrl).then(module => module.default({ print, printErr: print })),
		mainWindow.fetch(new URL('./repository.json', base)).then(r => r.json())
	]);
	const fs = git.FS;
	fs.mkdir('/checkout');
	fs.chdir('/checkout');
	for (const [name, data] of Object.entries(fixture.objects)) {
		const path = '.git/' + name;
		fs.mkdirTree(path.slice(0, path.lastIndexOf('/')));
		fs.writeFile(path, Uint8Array.from(atob(data), c => c.charCodeAt(0)));
	}
	fs.mkdir('src');
	for (const file of fixture.files) {
		fs.writeFile(file.path, file.content);
	}

	function run(...args: string[]): string {
		output.length = 0;
		const code = git.callMain(args);
		if (code !== 0) {
			throw new Error(output.join('\n') || `Git exited with code ${code}`);
		}
		return output.join('\n');
	}

	// Only the committed fixtures are exposed to the SCM provider. Resolve
	// paths from that fixed list, including when restoring saved tab state.
	const storageKey = `curves-${fixture.current}-${fixture.incoming}`;
	function stage(file: PreviewFile, text: string): void {
		// Use Git's index for partial staging while leaving the working copy alone.
		const working = fs.readFile(file.path);
		try {
			fs.writeFile(file.path, text);
			run('add', file.path);
			file.index = text;
			file.resolved = true;
		} finally {
			fs.writeFile(file.path, working);
		}
	}

	const saved: SavedFiles = JSON.parse(mainWindow.sessionStorage.getItem(storageKey) ?? '{}');
	for (const file of fixture.files) {
		const state = saved[file.path];
		if (state && typeof state.content === 'string' && typeof state.index === 'string') {
			file.content = state.content;
			fs.writeFile(file.path, state.content);
			if (state.resolved) {
				stage(file, state.index);
			}
		}
	}
	function persist(): void {
		mainWindow.sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(fixture.files.map(
			({ path, content, index, resolved }) => [path, { content, index, resolved }]
		))));
	}

	return {
		files: fixture.files,
		current: fixture.current,
		incoming: fixture.incoming,
		status() {
			const lines = run('status', '--porcelain').split('\n');
			const conflicts = new Set(lines.filter(l => l.startsWith('conflict:')).map(l => l.match(/ o:(\S+)/)?.[1]));
			return fixture.files.map(file => {
				const entry = lines.find(l => l.slice(3) === file.path);
				const conflict = conflicts.has(file.path);
				return {
					file, conflict,
					staged: !conflict && entry?.[0] === 'M',
					modified: !conflict && entry?.[1] === 'M'
				};
			});
		},
		write(file, text) {
			fs.writeFile(file.path, text);
			file.content = text;
			persist();
		},
		stage(file, text) {
			stage(file, text);
			persist();
		},
		reset() {
			mainWindow.sessionStorage.removeItem(storageKey);
		}
	};
}
