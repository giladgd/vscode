/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { dispatch, labels, tracking } from './curves-preview/scenarios.mts';

// Run with node scripts/curved-connectors-demo.mts [--operation merge|rebase|cherry-pick] [--json].
// Every run starts in a new directory. Never reset a repository the user may have edited.
const { values: { operation, json, preview } } = parseArgs({
	options: {
		operation: { type: 'string', default: 'merge' },
		json: { type: 'boolean', default: false },
		preview: { type: 'boolean', default: false }
	}
});
if (!['merge', 'rebase', 'cherry-pick'].includes(operation)) {
	throw new Error('Use --operation merge, rebase or cherry-pick.');
}

const temp = realpathSync(tmpdir());
const fromCheckout = relative(resolve(import.meta.dirname, '..'), temp);
if (!fromCheckout.startsWith('..' + sep)) {
	throw new Error('Choose a TMPDIR outside the VS Code checkout.');
}
const root = mkdtempSync(join(temp, 'vscode-connectors-'));
const diff = join(root, 'delivery-rates');
const merge = join(root, 'checkout');
const original = join(root, 'baseline', 'rates.ts');
const modified = join(diff, 'src', 'rates.ts');
const result = join(merge, 'src', 'checkout.ts');

const env = { ...process.env };
for (const key of Object.keys(env)) {
	if (key.startsWith('GIT_')) {
		delete env[key];
	}
}
env.GIT_CONFIG_NOSYSTEM = '1';
env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
if (preview) {
	env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = '2026-01-01T00:00:00Z';
}
const gitOptions = [
	'-c', 'user.name=Delivery Demo',
	'-c', 'user.email=demo@example.com',
	'-c', 'commit.gpgSign=false',
	'-c', 'core.hooksPath=' + join(root, 'no-hooks'),
	'-c', 'rerere.enabled=false',
	'-c', 'merge.conflictStyle=merge'
];

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', [...gitOptions, ...args], { cwd, env, encoding: 'utf8' }).trim();
}

function initialize(cwd: string): void {
	mkdirSync(join(cwd, 'src'), { recursive: true });
	git(cwd, 'init', '--quiet', '--initial-branch=main', '--object-format=sha1', '--template=');
	writeFileSync(join(cwd, 'tsconfig.json'), JSON.stringify({
		compilerOptions: { strict: true, target: 'ES2022', noEmit: true },
		...(preview && cwd === merge ? { files: ['src/checkout.ts', 'src/dispatch.ts', 'src/rates.ts', 'src/tracking.ts', 'src/labels.ts'] } : { include: ['src'] })
	}, null, '\t') + '\n');
}

function commit(cwd: string, message: string): void {
	git(cwd, 'add', '--', 'tsconfig.json', 'src');
	git(cwd, 'commit', '--quiet', '-m', message);
}

function rates(updated: boolean): string {
	const regions = ['BOS', 'LAX', 'DEN', 'PDX', 'SEA', 'ORD', 'ATL', 'MIA', 'JFK', 'SFO', 'DFW', 'PHL'];
	const routes = regions.flatMap((from, i) => regions.slice(0, 9).filter(to => from !== to)
		.map((to, j) => `\t'${from}-${to}': ${125 + ((i * 75 + j * 45) % 500)},`));
	const hubs = regions.map((code, i) => `\t{ code: '${code}', cutoff: ${14 + i % 5}, capacity: ${45 + 5 * i} },`);
	return `export interface Parcel {
	weightKg: number;
	distanceKm: number;
${updated ? '\tpriority: boolean;\n\tinsuredValue: number;\n' : ''}}

export interface Quote {
	cents: number;
	currency: 'USD';
}
${updated ? '' : `
const legacyFuelCharge = 65;
const remoteAreaFee = 180;
`}
const baseRate = 395;
const ratePerKilo = 85;

export function shippingCost(parcel: Parcel): number {
${updated ? `	const { weightKg, distanceKm, priority } = parcel;
	const weight = Math.ceil(weightKg) * ratePerKilo;
	const distance = Math.ceil(distanceKm / 100) * 35;
	const subtotal = baseRate + weight + distance;

	if (priority) {
		return Math.round(subtotal * 1.25);
	}

	return subtotal;` : `	const weight = parcel.weightKg * ratePerKilo;
	return baseRate + weight;`}
}

export function quote(parcel: Parcel): Quote {
	const cents = shippingCost(parcel);
${updated ? `	const insurance = Math.round(parcel.insuredValue * 0.01);
	return { cents: cents + insurance, currency: 'USD' };` : `	return { cents, currency: 'USD' };`}
}

export function isOversized(parcel: Parcel): boolean {
	return parcel.weightKg > ${updated ? 32 : 25};
}

export function estimateDays(parcel: Parcel): number {
	const transit = Math.ceil(parcel.distanceKm / ${updated ? 600 : 480});
	return Math.max(1, transit);
}

export function formatPrice(quote: Quote): string {
	return new Intl.NumberFormat('en-US', {
		style: 'currency',
		currency: quote.currency,
	}).format(quote.cents / 100);
}

export interface Hub {
	code: string;
	cutoff: number;
	capacity: number;
}

${updated ? `// Additional handling fees for direct routes, in cents.
export const routeFees: Record<string, number> = {
${routes.join('\n')}
};

` : ''}export const hubs: readonly Hub[] = [
${hubs.join('\n')}
];

export function findHub(code: string): Hub | undefined {
	return hubs.find(hub => hub.code === code.toUpperCase());
}

export function canDispatch(hub: Hub, parcels: Parcel[], hour: number): boolean {
	if (hour >= hub.cutoff || !parcels.length) {
		return false;
	}

	const weight = parcels.reduce((sum, p) => sum + p.weightKg, 0);
	return weight ${updated ? '<=' : '<'} hub.capacity;
}

export function describeRoute(from: Hub, to: Hub): string {
	return [from.code, to.code].join(' → ');
}

export function manifest(parcels: Parcel[]): Quote[] {
	return parcels.map(quote);
}
${updated ? `
export function routeFee(from: Hub, to: Hub): number {
	return routeFees[from.code + '-' + to.code] ?? 0;
}
` : ''}`;
}

function checkout(version: 'base' | 'current' | 'incoming'): string {
	const choose = <T extends string | number>(base: T, current: T, incoming: T) => ({ base, current, incoming })[version];
	return `export interface Order {
	subtotal: number;
	items: number;
	member: boolean;
	priority: boolean;
}

export const currency = 'USD';
export const maxItems = ${choose(20, 30, 20)};

export function isValid(order: Order): boolean {
	return order.items > 0 && order.items <= maxItems;
}

export function handlingFee(order: Order): number {
${choose('	return 250;', `	if (order.member) {
		return 0;
	}

	return 250;`, '	return 295;')}
}

export function pricePerItem(order: Order): number {
	return Math.round(order.subtotal / order.items);
}

export function deliveryDays(order: Order): number {
${choose('	return 5;', '	return 4;', `	if (order.priority) {
		return 1;
	}

	const extraDay = order.items > 10 ? 1 : 0;
	return 3 + extraDay;`)}
}

export function displayMoney(cents: number): string {
	return new Intl.NumberFormat('en-US', {
		style: 'currency',
		currency
	}).format(cents / 100);
}

export const retryPolicy = { attempts: ${choose(2, 4, 2)}, delayMs: ${choose(500, 500, 800)} };

export function retryDelay(attempt: number): number {
	return retryPolicy.delayMs * 2 ** attempt;
}

export const receiptFields = [
	'orderId',
${choose('', '\t\'membershipStatus\',\n', '\t\'deliveryWindow\',\n')}	'total',
];

export function receiptSummary(order: Order): string {
	const total = order.subtotal + handlingFee(order);
	return displayMoney(total);
}

export function freeShipping(order: Order): boolean {
	return order.subtotal >= ${choose(5000, 7500, 6500)};
}

export function deliveryLabel(order: Order): string {
	const days = deliveryDays(order);
	return days === 1 ? 'Tomorrow' : days + ' business days';
}

export const supportHours = '${choose('09:00–17:00', '09:00–17:00', '08:00–19:00')}';
`;
}

initialize(diff);
mkdirSync(join(root, 'baseline'));
writeFileSync(original, rates(false));
writeFileSync(modified, rates(false));
commit(diff, 'Calculate parcel rates and dispatch capacity');
writeFileSync(modified, rates(true));

function writePolicy(version: 'base' | 'current' | 'incoming'): void {
	writeFileSync(result, checkout(version));
	if (preview) {
		writeFileSync(join(merge, 'src/dispatch.ts'), dispatch(version));
	}
}

initialize(merge);
if (preview) {
	writeFileSync(join(merge, 'src/rates.ts'), rates(false));
	writeFileSync(join(merge, 'src/tracking.ts'), tracking(false));
	writeFileSync(join(merge, 'src/labels.ts'), labels(false));
}
writePolicy('base');
commit(merge, 'Introduce checkout policies');
const topic = 'express-delivery';
git(merge, 'branch', topic);
writePolicy('current');
commit(merge, 'Offer member benefits and larger orders');
git(merge, 'switch', '--quiet', topic);
writePolicy('incoming');
commit(merge, 'Add priority delivery and extended hours');

if (operation !== 'rebase') {
	git(merge, 'switch', '--quiet', 'main');
}
const args = operation === 'merge' ? ['merge', '--no-edit', '--no-commit', topic]
	: operation === 'rebase' ? ['rebase', 'main'] : ['cherry-pick', topic];
const conflict = spawnSync('git', [...gitOptions, ...args], { cwd: merge, env, encoding: 'utf8' });
if (conflict.status !== 1 || git(merge, 'ls-files', '--unmerged', 'src/checkout.ts').split('\n').length !== 3) {
	throw new Error('Expected three unmerged index stages.\n' + conflict.stdout + conflict.stderr);
}

if (preview) {
	writeFileSync(join(merge, 'src/rates.ts'), rates(true));
	writeFileSync(join(merge, 'src/tracking.ts'), tracking(true));
	writeFileSync(join(merge, 'src/labels.ts'), labels(true));
	git(merge, 'add', '--', 'src/labels.ts');
}

const demo = { root, diff, merge, original, modified, result, operation };
if (json) {
	console.log(JSON.stringify(demo));
} else {
	console.log(`Diff repository      ${diff}
Git ${operation} conflict   ${merge}
Direct comparison    ./scripts/code.sh --diff "${original}" "${modified}"

Open the checkout repository in Code - OSS. In Source Control, open checkout.ts under Merge Changes and choose Resolve in Merge Editor.
Run this script again for a fresh pair. Previous demo directories are left untouched.`);
}
