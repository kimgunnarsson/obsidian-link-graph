/** What clicks have pinned in the graph view, and the path between two pins. */
import type { DirectedGraph } from 'graphology';
import { breadthFirst } from './query';

/**
 * One pinned node, or two with the path between them: null when there is none, and
 * while there is one pin.
 */
export type Selection = { from: string; to: string | null; path: string[] | null } | null;

export type FindPath = (from: string, to: string) => string[] | null;

/**
 * sigma calls any two quick clicks a double-click, wherever they were. Only the
 * same node twice, or empty space, is one; another node is a click of its own.
 */
export class Clicks {
	private last: string | null = null;

	/**
	 * A click on `node`, or on empty space. Gives the number of clicks to take it
	 * for: the browser's `detail` counts on across nodes that are close together.
	 */
	single(node: string | null, detail = 1): number {
		const count = node === this.last ? detail : 1;
		this.last = node;
		return count;
	}

	/** Whether what sigma calls a double-click is a click on another node. */
	double(node: string | null): node is string {
		const other = node !== null && node !== this.last;
		this.last = node;
		return other;
	}
}

/** A shortest path in the drawn graph, either way along its links. */
export function pathIn(graph: DirectedGraph, from: string, to: string): string[] | null {
	const passable = (node: string) => {
		const { kind, attachment } = graph.getNodeAttributes(node);
		// The same rule as the command line: only notes link things up.
		return kind !== 'unresolved' && !attachment;
	};
	// Sorted, so that equally short paths are chosen between alike every time.
	const steps = (node: string) =>
		graph
			.neighbors(node)
			.sort()
			.map((to) => ({ to }));
	const found = breadthFirst(from, to, steps, passable);
	return found && found.map((step) => step.node);
}

const pin = (node: string): Selection => ({ from: node, to: null, path: null });

/**
 * A click in highlight mode. With a modifier it opens the note, as an escape
 * hatch, and pins nothing.
 */
export function click(
	selection: Selection,
	node: string,
	modifier: boolean,
	find: FindPath,
): { selection: Selection; open: boolean; noPath: boolean } {
	const result = (next: Selection, noPath = false) => ({
		selection: next,
		open: false,
		noPath,
	});
	if (modifier) return { selection, open: true, noPath: false };
	if (!selection) return result(pin(node));
	const { from, to } = selection;
	if (to !== null) {
		// Either end of a pair unpins and leaves the other; anywhere else starts over.
		return result(pin(node === from ? to : node === to ? from : node));
	}
	if (node === from) return result(null);
	const path = find(selection.from, node);
	return result({ from: selection.from, to: node, path }, path === null);
}

/** After the graph changed: pins on nodes that are gone are dropped. */
export function update(
	selection: Selection,
	has: (node: string) => boolean,
	find: FindPath,
): Selection {
	if (!selection) return null;
	const { from, to } = selection;
	if (to !== null && has(from) && has(to)) return { from, to, path: find(from, to) };
	if (has(from)) return pin(from);
	return to !== null && has(to) ? pin(to) : null;
}

/** Whether an update took the path away from a pair that had one. */
export const brokePath = (before: Selection, after: Selection): boolean =>
	Boolean(before?.path && after?.to && !after.path);

/** A change between opening and highlighting clears what was pinned. */
export const afterMode = (selection: Selection, was: boolean, is: boolean): Selection =>
	was === is ? selection : null;

/**
 * Whether Escape is for this view: only with something to clear, in the active
 * leaf or with the focus inside, and not while typing elsewhere.
 */
export function escapes(
	event: { key: string; defaultPrevented: boolean },
	view: { pinned: boolean; focusInside: boolean; leafActive: boolean; typing: boolean },
): boolean {
	if (event.key !== 'Escape' || event.defaultPrevented || !view.pinned) return false;
	return view.focusInside || (view.leafActive && !view.typing);
}

/** A line of text that can be interrupted for a while. */
export class Notice {
	private standing = '';
	private timer: number | null = null;

	constructor(
		private show: (text: string) => void,
		private later: (callback: () => void) => number,
		private cancel: (timer: number) => void,
	) {}

	/** What the line says when nothing is passing. Ends what is. */
	stand(text: string): void {
		this.standing = text;
		this.clear();
		this.show(text);
	}

	flash(text: string): void {
		this.clear();
		this.show(text);
		this.timer = this.later(() => this.end());
	}

	/** Ends a passing message, if there is one. */
	end(): void {
		if (this.timer === null) return;
		this.clear();
		this.show(this.standing);
	}

	private clear(): void {
		if (this.timer !== null) this.cancel(this.timer);
		this.timer = null;
	}
}
