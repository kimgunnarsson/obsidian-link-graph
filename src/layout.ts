import { DirectedGraph } from 'graphology';
import { DEFAULT_FORCES, Forces, Physics, settleTicks, Work } from './forces';
import { nodeSize } from './motion';
import { cyrb53 } from './serialise';
import type { DisplayEdge, DisplayNode } from './view-model';

/** A small offset taken from the key, so the same input looks the same. */
function seed(key: string): { x: number; y: number } {
	const hash = cyrb53(key);
	const part = (from: number) => parseInt(hash.slice(from, from + 6), 16) / 0xffffff;
	return { x: part(2) * 100 - 50, y: part(8) * 100 - 50 };
}

export interface Point {
	x: number;
	y: number;
}

/** Above this share of new nodes, the picture is laid out again as a whole. */
const MOSTLY_NEW = 0.2;

/** Enough for new notes to find their place among those that are held. */
const UPDATE_TICKS = 60;

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export interface Plan {
	/** How many simulation ticks the layout takes; 0 when nothing has to move. */
	ticks: number;
	work: Work;
	/** The nodes that stay put while the new ones settle. */
	held: ReadonlySet<string>;
	/** What moves the nodes; null when nothing has to. */
	physics: Physics | null;
	/**
	 * The graph, with everything in its place. Nodes that were to stay put go where
	 * `current` has them now, which a drag may have changed since the plan was made.
	 * Those in `except` are left as they are. It may be called while work remains.
	 */
	finish(
		current?: (key: string) => Point | undefined,
		except?: ReadonlySet<string>,
	): DirectedGraph;
}

/**
 * The display graph with positions and sizes. Nodes with a `previous` position
 * start there, and stay there unless much of the graph is new. The same input, in
 * any order, gives the same picture.
 */
export function planLayout(
	unsorted: DisplayNode[],
	links: DisplayEdge[],
	previous: (key: string) => Point | undefined = () => undefined,
	forces: Forces = DEFAULT_FORCES,
): Plan {
	// d3 starts and ticks nodes in the order given, so that must not be the base's.
	const nodes = [...unsorted].sort((a, b) => byKey(a.key, b.key));
	const edges = [...links].sort(
		(a, b) => byKey(a.source, b.source) || byKey(a.target, b.target),
	);
	const graph = new DirectedGraph();
	const added: string[] = [];
	for (const { key, label, kind, attachment } of nodes) {
		const at = previous(key);
		if (!at) added.push(key);
		// Only the position carries over; everything else comes from the new graph.
		graph.addNode(key, { label, kind, attachment, x: at?.x ?? 0, y: at?.y ?? 0 });
	}
	for (const { source, target, rels, tone } of edges) {
		graph.addDirectedEdge(source, target, rels ? { rels, tone } : {});
	}
	graph.forEachNode((key) => {
		graph.setNodeAttribute(key, 'size', nodeSize(graph.degree(key)));
	});

	const settled = added.length <= graph.order * MOSTLY_NEW;
	const isNew = new Set(added);
	const held = new Set(settled ? nodes.map((n) => n.key).filter((k) => !isNew.has(k)) : []);
	let physics: Physics | null = null;
	let ticks = 0;
	let work: Work = () => true;
	if (graph.order > 1 && added.length > 0) {
		const bodies = nodes.map(({ key }) => {
			if (!isNew.has(key)) {
				const { x, y } = graph.getNodeAttributes(key) as Point;
				return { key, x, y };
			}
			// From d3's spiral, unless there is a picture for it to join.
			if (!settled) return { key };
			// A new node starts beside what it links to.
			const near = graph.neighbors(key).filter((n) => !isNew.has(n));
			const mean = (axis: 'x' | 'y') =>
				near.reduce((sum, n) => sum + (graph.getNodeAttribute(n, axis) as number), 0) /
				(near.length || 1);
			const offset = seed(key);
			const reach = near.length > 0 ? 1 : 10;
			return { key, x: mean('x') + offset.x * reach, y: mean('y') + offset.y * reach };
		});
		physics = new Physics(bodies, edges, forces);
		for (const key of held) physics.fix(key);
		ticks = settleTicks(graph.order);
		if (settled) ticks = Math.min(ticks, UPDATE_TICKS);
		work = physics.settling(ticks);
	}

	return {
		ticks,
		work,
		held,
		physics,
		finish: (current = () => undefined, except) => {
			graph.updateEachNodeAttributes(
				(key, attributes) => {
					if (except?.has(key)) return attributes;
					const at = (held.has(key) ? current(key) : undefined) ?? physics?.at(key);
					return at ? Object.assign(attributes, { x: at.x, y: at.y }) : attributes;
				},
				{ attributes: ['x', 'y'] },
			);
			return graph;
		},
	};
}

/** The plan carried out in one go. */
export function layOut(...input: Parameters<typeof planLayout>): DirectedGraph {
	const plan = planLayout(...input);
	plan.work(() => false);
	return plan.finish();
}
