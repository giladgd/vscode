/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Export only the generated worktree, object database, index and merge refs.
 * No configuration, hooks, logs, credentials or files from the host checkout. */
export function createFixture() {
	const { root, merge } = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, '../curved-connectors-demo.mts'), '--preview', '--json'], { encoding: 'utf8' }));
	try {
		const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
		const git = (...args: string[]) => execFileSync('git', args, { cwd: merge, env, encoding: 'utf8' });
		const objects: Record<string, string> = {};
		for (const path of readdirSync(join(merge, '.git'), { recursive: true, encoding: 'utf8' })) {
			const name = path.replaceAll('\\', '/');
			if (/^(HEAD|MERGE_HEAD|index|refs\/heads\/(main|express-delivery)|objects\/[a-f0-9]{2}\/[a-f0-9]{38})$/.test(name)) {
				objects[name] = readFileSync(join(merge, '.git', path)).toString('base64');
			}
		}

		const files = git('ls-files', '--deduplicate').trimEnd().split('\n').map(path => {
			const head = git('show', 'HEAD:' + path);
			const stages = git('ls-files', '--unmerged', '--', path);
			const revision = (stage: number) => git('show', `:${stage}:${path}`);
			return {
				path, head, content: readFileSync(join(merge, path), 'utf8'),
				index: stages ? head : revision(0),
				conflict: stages ? { base: revision(1), current: revision(2), incoming: revision(3) } : undefined,
			};
		});
		if (files.filter(f => f.conflict).length !== 2 || !git('status', '--porcelain').includes(' M src/tracking.ts')) {
			throw new Error('The preview needs two real conflicts and a long working tree diff.');
		}
		return {
			objects, files,
			current: git('rev-parse', '--short', 'HEAD').trim(),
			incoming: git('rev-parse', '--short', 'MERGE_HEAD').trim()
		};
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}
