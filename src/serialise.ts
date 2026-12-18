import type { MultiDirectedGraph } from 'graphology';

export const FORMAT_VERSION = 1;

export interface Header {
	pluginVersion: string;
	/** ISO 8601 time of this build. Ignored when comparing content. */
	builtAt: string;
}

/** 53-bit non-cryptographic string hash (cyrb53). */
export function cyrb53(text: string): string {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		h1 = Math.imul(h1 ^ c, 2654435761);
		h2 = Math.imul(h2 ^ c, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A copy with every object's keys in a fixed order. */
export function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value === null || typeof value !== 'object' || value instanceof Date) return value;
	return Object.fromEntries(
		Object.entries(value)
			.sort(([a], [b]) => compare(a, b))
			.map(([k, v]) => [k, sortKeys(v)]),
	);
}

/** The header's description of what the graph holds. */
export function summarise(graph: MultiDirectedGraph) {
	const nodeTypes = new Map<string, number>();
	const edgeRels = new Map<string, number>();
	const count = (map: Map<string, number>, key: string) =>
		map.set(key, (map.get(key) ?? 0) + 1);
	let unresolved = 0;
	graph.forEachNode((_, attributes) => {
		if (attributes.unresolved) unresolved++;
		if (attributes.type !== undefined) count(nodeTypes, attributes.type as string);
	});
	graph.forEachEdge((_, attributes) => count(edgeRels, attributes.rel as string));
	return {
		counts: { nodes: graph.order, edges: graph.size, unresolved },
		nodeTypes: sortKeys(Object.fromEntries(nodeTypes)) as Record<string, number>,
		edgeRels: sortKeys(Object.fromEntries(edgeRels)) as Record<string, number>,
	};
}

/** Compact JSON with the header, and then each node and edge, on a line of its own. */
function byLine(output: { options: object; attributes: object; nodes: object[]; edges: object[] }) {
	const list = (name: string, items: object[]) =>
		[`"${name}":[`, ...(items.length ? [items.map((i) => JSON.stringify(i)).join(',\n')] : []), ']']
			.join('\n');
	const text = [
		`{"options":${JSON.stringify(output.options)},`,
		`"attributes":${JSON.stringify(output.attributes)},`,
		`${list('nodes', output.nodes)},`,
		`${list('edges', output.edges)}}`,
	].join('\n');
	// JSON leaves these as they are, but some tools end a line at them. They can only be
	// inside strings, so escaping them changes nothing that is read.
	return text.replace(
		/[\u0085\u2028\u2029]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
	);
}

export function serialise(graph: MultiDirectedGraph, header: Header, pretty = false): string {
	const data = graph.export();
	const byKey = (a: { key?: string }, b: { key?: string }) => compare(a.key!, b.key!);

	const { counts, nodeTypes, edgeRels } = summarise(graph);

	const output = {
		options: { type: 'directed', multi: true, allowSelfLoops: true },
		attributes: {
			generator: 'link-graph',
			pluginVersion: header.pluginVersion,
			formatVersion: FORMAT_VERSION,
			builtAt: header.builtAt,
			counts,
			nodeTypes,
			edgeRels,
		},
		nodes: data.nodes
			.sort(byKey)
			.map((n) => ({ key: n.key, attributes: sortKeys(n.attributes) })),
		edges: data.edges.sort(byKey).map((e) => ({
			key: e.key,
			source: e.source,
			target: e.target,
			attributes: sortKeys(e.attributes),
		})),
	};
	return (pretty ? JSON.stringify(output, null, '\t') : byLine(output)) + '\n';
}

/** A serialised export without its build time, for comparing content. */
export function withoutBuiltAt(json: string): string {
	// The header comes before the nodes, so the first match is the header's.
	return json.replace(/"builtAt": ?"[^"]*"/, '"builtAt":""');
}
