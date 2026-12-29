/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// The demo is a shipping service. These are source files in the temporary
// repository, never fixtures injected into either editor.
export function tracking(updated: boolean): string {
	const events = [
		['created', 'A shipping label was printed'],
		['collected', 'Collected from the sender'],
		['sorted', 'Sorted at the origin depot'],
		['transit', 'In transit to the destination depot'],
		['customs', 'Awaiting customs clearance'],
		['cleared', 'Released by customs'],
		['arrived', 'Received at the destination depot'],
		['outForDelivery', 'On the way to the recipient'],
		['attempted', 'Delivery attempted'],
		['pickup', 'Ready for collection'],
		['delayed', 'Delayed in transit'],
		['damaged', 'Inspection required'],
		['returned', 'Sent back to the sender'],
		['delivered', 'Delivered to the recipient'],
	] as const;
	const messages = events.map(([id, title], index) => `	${id}: {
		title: '${title}',
		sendEmail: ${['collected', 'delayed', 'pickup', 'delivered'].includes(id)},
		terminal: ${['returned', 'delivered'].includes(id)},
		order: ${index * 10},
	},`).join('\n');

	return `export interface TrackingEvent {
	code: keyof typeof eventTypes;
	timestamp: number;
	depot: string;
${updated ? '\tmessage?: string;\n\testimatedArrival?: number;\n' : ''}}

export const refreshInterval = ${updated ? 30 : 60} * 1000;

export const eventTypes = {
${messages}
} as const;

export function formatUpdate(event: TrackingEvent): string {
	const { title } = eventTypes[event.code];
${updated ? `	if (event.message) {
		return title + ' · ' + event.message;
	}

	const depot = event.depot.trim();
	return depot ? title + ' (' + depot + ')' : title;` : `	return title + ': ' + event.depot;`}
}

export function sortHistory(history: readonly TrackingEvent[]): TrackingEvent[] {
	return [...history].sort((a, b) => {
		const delta = b.timestamp - a.timestamp;
		if (delta !== 0) {
			return delta;
		}
		return eventTypes[b.code].order - eventTypes[a.code].order;
	});
}

export function resolveStatus(history: readonly TrackingEvent[]) {
	const [latest] = sortHistory(history);
	if (!latest) {
		return undefined;
	}

	const info = eventTypes[latest.code];
	return {
		title: formatUpdate(latest),
		lastUpdate: latest.timestamp,
		complete: info.terminal,
		notify: info.sendEmail,
	};
}
${updated ? '' : `
export function lastDepot(history: TrackingEvent[]): string {
	const latest = sortHistory(history)[0];
	return latest?.depot ?? 'Unknown';
}
`}
export function shouldRefresh(history: readonly TrackingEvent[], now: number): boolean {
	const status = resolveStatus(history);
	return !status || (!status.complete && now - status.lastUpdate >= refreshInterval);
}

export function countStops(history: readonly TrackingEvent[]): number {
	const depots = new Set<string>();
	for (const scan of history) {
		if (scan.depot) {
			depots.add(scan.depot);
		}
	}
	return depots.size;
}

export function groupByDepot(history: readonly TrackingEvent[]) {
	const groups = new Map<string, TrackingEvent[]>();
	for (const scan of history) {
		const group = groups.get(scan.depot) ?? [];
		group.push(scan);
		groups.set(scan.depot, group);
	}
	return groups;
}

export function notifyRecipient(event: TrackingEvent): boolean {
	return eventTypes[event.code].sendEmail${updated ? ` || event.code === 'attempted'` : ''};
}
${updated ? `
export function remainingHours(event: TrackingEvent, now: number): number | undefined {
	if (!event.estimatedArrival) {
		return undefined;
	}

	const duration = Math.max(0, event.estimatedArrival - now);
	return Math.ceil(duration / 3_600_000);
}
` : ''}`;
}

export function dispatch(version: 'base' | 'current' | 'incoming'): string {
	const pick = (base: string, current: string, incoming: string) => ({ base, current, incoming })[version];
	const slots = Array.from({ length: 7 }, (_, day) => {
		const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day];
		const hours = day === 0 || day === 6 ? [10, 14] : [8, 10, 12, 14, 16, 18];
		return `	// ${weekday}\n${hours.map(hour => `	{ day: ${day}, hour: ${hour}, capacity: ${hour < 12 ? 32 : 24} },`).join('\n')}`;
	});
	return `export interface DispatchSlot {
	day: number;
	hour: number;
	capacity: number;
}

export interface Shipment {
	id: string;
	weight: number;
	priority: boolean;
}

export const maxWeight = ${version === 'current' ? 35 : 30};

export function rank(shipment: Shipment): number {
${pick('	return 0;', `	const heavy = shipment.weight > 20;
	return heavy ? 2 : 1;`, `	if (shipment.priority) {
		return 0;
	}

	return 1;`)}
}

export function compare(a: Shipment, b: Shipment): number {
	return rank(a) - rank(b) || a.id.localeCompare(b.id);
}

export const dispatchSlots: readonly DispatchSlot[] = [
${slots.join('\n')}
];

export function slotsForDay(day: number): DispatchSlot[] {
	return dispatchSlots.filter(slot => slot.day === day);
}

export function availableCapacity(slot: DispatchSlot, taken: number) {
${pick('	return slot.capacity - taken;', '	return Math.max(0, slot.capacity - taken);', `	const reserve = slot.hour >= 16 ? 3 : 1;
	const remaining = slot.capacity - taken;
	return remaining - reserve;`)}
}

export function nextAvailable(day: number, hour: number): DispatchSlot | undefined {
	for (const slot of slotsForDay(day)) {
		if (slot.hour >= hour && slot.capacity > 0) {
			return slot;
		}
	}
	return undefined;
}

export function planBatch(shipments: readonly Shipment[], limit: number) {
	const sorted = [...shipments].sort(compare);
	const planned: Shipment[] = [];
	let weight = 0;
	for (const shipment of sorted) {
		if (planned.length >= limit) {
			break;
		}
		if (shipment.weight > maxWeight) {
			continue;
		}
		planned.push(shipment);
		weight += shipment.weight;
	}
	return { planned, weight };
}

export function canShip(shipment: Shipment) {
	return shipment.weight > 0 && shipment.weight <= maxWeight;
}

${pick(`export function defaultLimit(): number {
	return 24;
}`, '', `export function defaultLimit(day = new Date().getDay()): number {
	const capacities = slotsForDay(day).map(slot => slot.capacity);
	return Math.min(...capacities);
}`)}

export function requiresSignature(shipment: Shipment) {
	return shipment.weight >= ${version === 'incoming' ? 15 : 20};
}
`;
}

export function labels(updated: boolean): string {
	return `export interface Address {
	recipient: string;
	street: string;
	city: string;
	postcode: string;
${updated ? '\tcountry: string;\n' : ''}}

export function shippingLabel(address: Address): string {
	return [
		address.recipient,
		address.street,
		address.city + ' ' + address.postcode,
${updated ? '\t\taddress.country.toUpperCase(),\n' : ''}	].join('\\n');
}
`;
}
