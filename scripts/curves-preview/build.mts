/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, resolve } from 'node:path';
import { createFixture } from './repository.mts';

const here = import.meta.dirname;
const root = resolve(here, '../..');
process.chdir(root);
const output = '.build/curves-preview';
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const run = (...args: string[]) => execFileSync(process.execPath, args, {
	stdio: 'inherit',
	env: { ...process.env, BUILD_SOURCEVERSION: revision, VSCODE_WEB_BUILTIN_EXTENSIONS: join(output, 'extensions') }
});
const copy = (source: string, destination: string) => cpSync(source, destination, {
	recursive: true, dereference: true,
	filter: path => !path.endsWith('.map') && !path.endsWith('/node_modules')
});

// Use the same built-in extension scanner and web bundles as Code OSS.
// Stage a curated set so other local extension builds cannot leak into Pages.
run('extensions/typescript-language-features/esbuild.browser.mts', '--production');
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
const extensions = join(output, 'extensions');
for (const id of ['theme-defaults', 'theme-modern-icons', 'theme-seti', 'typescript-basics', 'typescript-language-features', 'javascript', 'json']) {
	const from = join('extensions', id);
	const to = join(extensions, id);
	mkdirSync(to, { recursive: true });
	for (const part of readdirSync(from)) {
		if (/^(package(\.nls)?\.json|.*language-configuration\.json|themes|fileicons|icons|media|resources|schemas|snippets|syntaxes|ThirdPartyNotices\.txt)$/.test(part)) {
			copy(join(from, part), join(to, part));
		}
	}
	if (id === 'typescript-language-features') {
		copy(join(from, 'dist/browser'), join(to, 'dist/browser'));
	}
}
copy('node_modules/@vscode/codicons/dist/codicon.ttf', 'src/vs/base/browser/ui/codicons/codicon/codicon.ttf');
run('build/next/index.ts', 'bundle', '--target', 'web', '--out', join(output, 'out'), '--minify');
// The separate Agents window is not part of the editor preview.
rmSync(join(output, 'out/vs/sessions'), { recursive: true, force: true });
for (const path of readdirSync(join(output, 'out'), { recursive: true, encoding: 'utf8' })) {
	if (path.endsWith('.map')) {
		rmSync(join(output, 'out', path));
	}
}

for (const path of ['@vscode/diff', '@vscode/iconv-lite-umd', '@vscode/tree-sitter-wasm', '@vscode/vscode-languagedetection', 'vscode-oniguruma', 'vscode-textmate', 'jschardet']) {
	copy(join('remote/web/node_modules', path), join(output, 'node_modules', path));
}
for (const name of ['lg2.js', 'lg2.wasm', 'COPYING']) {
	copy(join(here, 'node_modules/wasm-git', name), join(output, 'git', name));
}
for (const name of ['LICENSE.txt', 'ThirdPartyNotices.txt']) {
	copyFileSync(name, join(output, name));
}
for (const name of ['main', 'isolation']) {
	const script = readFileSync(join(here, name + '.mts'), 'utf8');
	writeFileSync(join(output, name + '.js'), stripTypeScriptTypes(script));
}
writeFileSync(join(output, 'index.html'), readFileSync(join(here, 'index.html'), 'utf8').replaceAll('{{revision}}', revision));
writeFileSync(join(output, 'repository.json'), JSON.stringify(createFixture()));
writeFileSync(join(output, 'version.txt'), revision + '\n');
writeFileSync(join(output, '.nojekyll'), '');
console.log(`Built Code OSS ${revision.slice(0, 9)} in ${output}`);
