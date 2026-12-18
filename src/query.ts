import type { MultiDirectedGraph } from 'graphology';
import { sortKeys, summarise } from './serialise';

export type Direction = 'in' | 'out' | 'both';

export interface QueryNode {
	key: string;
	attributes: unknown;
}

export interface QueryEdge {
	key: string;
	source: string;
	target: string;
	attributes: unknown;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const fold = (s: string) => s.normalize('NFC').toLowerCase();

/** The vault path a wikilink to `name` would open, if any. */
export type Resolve = (name: string) => string | null;

/** The node a user means by `input`: a path (`.md` optional, any case) or a link name. */
export function findNode(
	graph: MultiDirectedGraph,
	input: string,
	resolve: Resolve = () => null,
): string {
	if (graph.hasNode(input)) return input;
	const wanted = fold(input.replace(/^\/+/, ''));
	const keys = graph.nodes().sort(compare);
	const found =
		keys.find((key) => fold(key) === wanted) ??
		keys.find((key) => fold(key) === `${wanted}.md`);
	if (found !== undefined) return found;
	const linked = resolve(input);
	if (linked !== null && graph.hasNode(linked)) return linked;
	// The link may open a note that was left out while another has the same name.
	const name = (path: string) => fold(path.slice(path.lastIndexOf('/') + 1)).replace(/\.md$/, '');
	const named = keys.filter(
		(key) => !graph.getNodeAttribute(key, 'unresolved') && name(key) === wanted.replace(/\.md$/, ''),
	);
	if (named.length === 1) return named[0]!;
	// Says the same for a missing note and an excluded one.
	throw new Error(`Unknown note: ${input}`);
}

const toNode = (graph: MultiDirectedGraph, key: string): QueryNode => ({
	key,
	attributes: sortKeys(graph.getNodeAttributes(key)),
});

const toEdge = (graph: MultiDirectedGraph, key: string): QueryEdge => ({
	key,
	source: graph.source(key),
	target: graph.target(key),
	attributes: sortKeys(graph.getEdgeAttributes(key)),
});

/** The edges at a node in the given direction, each once, with the node at the far end. */
function steps(
	graph: MultiDirectedGraph,
	node: string,
	direction: Direction,
	rels: ReadonlySet<string> | null,
): { edge: string; to: string; rel: string }[] {
	const found = new Map<string, { edge: string; to: string; rel: string }>();
	const add = (edge: string, to: string, rel: string) => {
		if (!rels || rels.has(rel)) found.set(edge, { edge, to, rel });
	};
	if (direction !== 'in') {
		graph.forEachOutEdge(node, (edge, a, _source, target) => add(edge, target, a.rel as string));
	}
	if (direction !== 'out') {
		graph.forEachInEdge(node, (edge, a, source) => add(edge, source, a.rel as string));
	}
	return [...found.values()].sort(
		(a, b) => compare(a.to, b.to) || compare(a.rel, b.rel) || compare(a.edge, b.edge),
	);
}

export function neighbours(
	graph: MultiDirectedGraph,
	path: string,
	direction: Direction = 'both',
	rels: ReadonlySet<string> | null = null,
	resolve?: Resolve,
) {
	const node = findNode(graph, path, resolve);
	const found = steps(graph, node, direction, rels);
	return {
		node: toNode(graph, node),
		// A self-link appears among the edges; the note is not its own neighbour.
		nodes: [...new Set(found.map((s) => s.to))]
			.filter((key) => key !== node)
			.map((key) => toNode(graph, key)),
		edges: found
			.map((s) => s.edge)
			.sort(compare)
			.map((key) => toEdge(graph, key)),
	};
}

/**
 * Breadth-first, so the first route found is a shortest one. Gives the nodes from
 * `start` to `goal`, each with the step that reached it. Only `passable` nodes are
 * gone through; the ends need not be.
 */
export function breadthFirst<Step extends { to: string }>(
	start: string,
	goal: string,
	steps: (node: string) => Step[],
	passable: (node: string) => boolean,
): { node: string; step: Step | null }[] | null {
	const cameFrom = new Map<string, { node: string; step: Step } | null>([[start, null]]);
	const queue = [start];

	for (let i = 0; i < queue.length && !cameFrom.has(goal); i++) {
		const node = queue[i]!;
		if (node !== start && !passable(node)) continue;
		for (const step of steps(node)) {
			if (cameFrom.has(step.to)) continue;
			cameFrom.set(step.to, { node, step });
			queue.push(step.to);
		}
	}
	if (!cameFrom.has(goal)) return null;

	const route: { node: string; step: Step | null }[] = [];
	for (let at: string | null = goal; at !== null; ) {
		const from: { node: string; step: Step } | null = cameFrom.get(at)!;
		route.unshift({ node: at, step: from?.step ?? null });
		at = from?.node ?? null;
	}
	return route;
}

export function shortestPath(
	graph: MultiDirectedGraph,
	from: string,
	to: string,
	direction: 'out' | 'both' = 'out',
	rels: ReadonlySet<string> | null = null,
	resolve?: Resolve,
): { nodes: QueryNode[]; edges: QueryEdge[] } | null {
	const route = breadthFirst(
		findNode(graph, from, resolve),
		findNode(graph, to, resolve),
		(node) => steps(graph, node, direction, rels),
		// Only notes link things up: not missing ones, nor attachments. Two notes
		// naming the same missing note are not thereby connected.
		(node) => {
			const { unresolved, attachment } = graph.getNodeAttributes(node);
			return !unresolved && !attachment;
		},
	);
	if (!route) return null;
	return {
		nodes: route.map(({ node }) => toNode(graph, node)),
		edges: route.flatMap(({ step }) => (step ? [toEdge(graph, step.edge)] : [])),
	};
}

export const schema = summarise;
