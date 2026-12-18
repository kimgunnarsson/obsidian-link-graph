import type { MultiDirectedGraph } from 'graphology';
import { Forces, readForces } from './forces';
import type { PaletteName } from './groups';
import { edgeTone, relTones } from './link-colours';
import { summarise } from './serialise';

/** Above this the view shows a message, as layout would freeze the app. */
export const MAX_VIEW_NODES = 3000;
export const MAX_MOBILE_NODES = 1000;

export function tooLargeMessage(count: number, entries: number, max: number): string {
	return entries > max
		? `${entries} notes is too many to draw. Filter the base to ${max} or fewer.`
		: `With neighbours and unresolved links there are ${count} nodes, more than ${max}. ` +
				'Turn those options off or filter the base further.';
}

export function unknownRels(graph: MultiDirectedGraph, options: ViewOptions): string[] {
	if (options.rels.length === 0) return [];
	const known = new Set(Object.keys(summarise(graph).edgeRels));
	return options.rels.filter((rel) => !known.has(rel));
}

export interface ViewOptions {
	/** Link types to show. Empty means all. */
	rels: string[];
	arrows: boolean;
	neighbours: boolean;
	unresolved: boolean;
	/** What a click on a note does. */
	clickAction: 'open' | 'highlight';
	/** Colour nodes by the core graph's colour groups too. */
	coreGroups: boolean;
	colourLinks: boolean;
	/** The layout sliders. */
	forces: Forces;
}

/** How the mode button looks in a mode, and the mode a press of it gives. */
export function modeButton(action: ViewOptions['clickAction']) {
	return action === 'highlight'
		? ({
				icon: 'route',
				label: 'Highlight mode: on',
				active: true,
				next: 'open',
			} as const)
		: ({
				icon: 'mouse-pointer-click',
				label: 'Highlight mode: off',
				active: false,
				next: 'highlight',
			} as const);
}

/** Bases does not apply an option's declared default, and the file may be hand-edited. */
export function viewOptions(get: (key: string) => unknown): ViewOptions {
	const flag = (key: string, fallback: boolean) => {
		const value = get(key);
		return typeof value === 'boolean' ? value : fallback;
	};
	const raw = get('rels');
	const list: unknown[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
	return {
		rels: list
			.filter((r): r is string => typeof r === 'string')
			.map((r) => r.trim())
			.filter(Boolean)
			.sort(),
		arrows: flag('arrows', true),
		neighbours: flag('neighbours', false),
		unresolved: flag('unresolved', false),
		clickAction: get('clickAction') === 'highlight' ? 'highlight' : 'open',
		coreGroups: flag('coreGroups', false),
		colourLinks: flag('colourLinks', false),
		forces: readForces(get),
	};
}

export interface DisplayNode {
	key: string;
	label: string;
	/** `neighbour` is a note outside the base's filter. */
	kind: 'entry' | 'neighbour' | 'unresolved';
	/** A file that is not a note. */
	attachment?: true;
}

export interface DisplayEdge {
	source: string;
	target: string;
	/** The link types it stands for, and its colour, when links are coloured. */
	rels?: string[];
	tone?: PaletteName;
}

export type Display =
	| { tooLarge: false; nodes: DisplayNode[]; edges: DisplayEdge[] }
	| { tooLarge: true; count: number; entries: number };

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const baseName = (path: string) =>
	path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');

/** What must differ for the view to need another look. */
export function inputKey(paths: string[], options: ViewOptions, version: number): string {
	return JSON.stringify([[...paths].sort(compare), options, version]);
}

/**
 * The base's entries as nodes, joined by the graph's links. An entry the graph does
 * not hold, such as an excluded note, is a node with no links.
 */
export function displayGraph(
	paths: string[],
	graph: MultiDirectedGraph,
	options: ViewOptions,
	max = MAX_VIEW_NODES,
): Display {
	const entries = new Set(paths);
	if (entries.size > max) return { tooLarge: true, count: entries.size, entries: entries.size };

	const rels = new Set(options.rels);
	const wanted = (rel: unknown) => rels.size === 0 || rels.has(rel as string);
	const isUnresolved = (key: string) => graph.getNodeAttribute(key, 'unresolved') === true;

	const shown = new Set(entries);
	for (const path of entries) {
		if (!graph.hasNode(path)) continue;
		graph.forEachEdge(path, (_, attributes, source, target) => {
			if (!wanted(attributes.rel)) return;
			const other = source === path ? target : source;
			if (isUnresolved(other) ? options.unresolved : options.neighbours) shown.add(other);
		});
	}
	if (shown.size > max) return { tooLarge: true, count: shown.size, entries: entries.size };

	const nodes = [...shown].sort(compare).map((key): DisplayNode => {
		const known = graph.hasNode(key);
		return {
			key,
			label: known ? (graph.getNodeAttribute(key, 'label') as string) : baseName(key),
			kind: known && isUnresolved(key) ? 'unresolved' : entries.has(key) ? 'entry' : 'neighbour',
			...(known && graph.getNodeAttribute(key, 'attachment') === true && { attachment: true }),
		};
	});

	// One line for each direction between two notes, however many link types.
	const edges = new Map<string, DisplayEdge>();
	for (const { key: source } of nodes) {
		if (!graph.hasNode(source)) continue;
		graph.forEachOutEdge(source, (_, attributes, from, target) => {
			if (from === target || !shown.has(target) || !wanted(attributes.rel)) return;
			// One hop from the filter: not links among the notes outside it.
			if (!entries.has(from) && !entries.has(target)) return;
			const id = JSON.stringify([from, target]);
			const edge = edges.get(id) ?? { source: from, target };
			if (options.colourLinks) {
				edge.rels = [...new Set([...(edge.rels ?? []), attributes.rel as string])].sort(compare);
			}
			edges.set(id, edge);
		});
	}
	if (options.colourLinks) {
		const tones = relTones(Object.keys(summarise(graph).edgeRels));
		for (const edge of edges.values()) {
			const tone = edgeTone(edge.rels!, tones);
			if (tone) edge.tone = tone;
		}
	}

	return {
		tooLarge: false,
		nodes,
		edges: [...edges.keys()].sort(compare).map((k) => edges.get(k)!),
	};
}
