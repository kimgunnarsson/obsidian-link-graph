import { DirectedGraph } from 'graphology';
import { describe, expect, it } from 'vitest';
import {
	afterMode,
	brokePath,
	click,
	Clicks,
	escapes,
	Notice,
	pathIn,
	Selection,
	update,
} from '../src/selection';

/** a → b ← c, a → ghost → d, a → image → d; e alone. */
function sample() {
	const graph = new DirectedGraph();
	for (const key of ['a', 'b', 'c', 'd', 'e']) graph.addNode(key, { kind: 'entry' });
	graph.addNode('ghost', { kind: 'unresolved' });
	graph.addNode('image', { kind: 'neighbour', attachment: true });
	for (const [from, to] of [
		['a', 'b'],
		['c', 'b'],
		['a', 'ghost'],
		['ghost', 'd'],
		['a', 'image'],
		['image', 'd'],
	]) {
		graph.addDirectedEdge(from, to);
	}
	return graph;
}
const graph = sample();
const find = (from: string, to: string) => pathIn(graph, from, to);
const press = (selection: Selection, node: string, modifier = false) =>
	click(selection, node, modifier, find);
const pinned = (node: string) => ({ from: node, to: null, path: null });

describe('pathIn', () => {
	it('follows links either way', () => {
		expect(find('a', 'c')).toEqual(['a', 'b', 'c']);
	});

	it('does not pass through missing notes or attachments, but ends at them', () => {
		expect(find('a', 'd')).toBeNull();
		expect(find('a', 'ghost')).toEqual(['a', 'ghost']);
		expect(find('ghost', 'd')).toEqual(['ghost', 'd']);
		expect(find('a', 'image')).toEqual(['a', 'image']);
	});
});

describe('click', () => {
	it('pins, then finds the path to the next', () => {
		const first = press(null, 'a');
		expect(first).toEqual({ selection: pinned('a'), open: false, noPath: false });
		expect(press(first.selection, 'c').selection).toEqual({
			from: 'a',
			to: 'c',
			path: ['a', 'b', 'c'],
		});
	});

	it('unpins a single pin on it', () => {
		expect(press(pinned('a'), 'a').selection).toBeNull();
	});

	it('unpins either end of a pair, keeping the other', () => {
		const pair = press(pinned('a'), 'c').selection;
		expect(press(pair, 'a').selection).toEqual(pinned('c'));
		expect(press(pair, 'c').selection).toEqual(pinned('a'));
		const apart: Selection = { from: 'a', to: 'e', path: null };
		expect(press(apart, 'e').selection).toEqual(pinned('a'));
	});

	it('starts over on any other node', () => {
		const pair = press(pinned('a'), 'c').selection;
		expect(press(pair, 'e').selection).toEqual(pinned('e'));
	});

	it('keeps both pins when there is no path, and says so', () => {
		expect(press(pinned('a'), 'e')).toEqual({
			selection: { from: 'a', to: 'e', path: null },
			open: false,
			noPath: true,
		});
	});

	it('only opens with a modifier', () => {
		const selection = pinned('a');
		expect(press(selection, 'c', true)).toEqual({ selection, open: true, noPath: false });
		expect(press(null, 'c', true).selection).toBeNull();
	});
});

describe('Clicks', () => {
	it('takes a quick click on another node for a click, not a double-click', () => {
		const clicks = new Clicks();
		clicks.single('a');
		expect(clicks.double('b')).toBe(true);
		// Then the same node again, quickly: that one is a double-click.
		expect(clicks.double('b')).toBe(false);
		expect(clicks.double(null)).toBe(false);
		// Empty space, then a node.
		clicks.single(null);
		expect(clicks.double('a')).toBe(true);
	});
});

describe('update', () => {
	const without = (gone: string) => (node: string) => node !== gone;
	const pair: Selection = { from: 'a', to: 'c', path: ['a', 'b', 'c'] };

	it('recomputes the path', () => {
		expect(update(pair, () => true, () => ['a', 'c'])).toEqual({
			...pair,
			path: ['a', 'c'],
		});
	});

	it('drops the pins of removed nodes, keeping the other', () => {
		expect(update(pair, without('c'), find)).toEqual(pinned('a'));
		expect(update(pair, without('a'), find)).toEqual(pinned('c'));
		expect(update(pinned('a'), without('a'), find)).toBeNull();
		expect(update(pair, () => false, find)).toBeNull();
		expect(update(null, () => true, find)).toBeNull();
	});
});

describe('a fast third click', () => {
	it('counts as one on another node, however the browser counted it', () => {
		const clicks = new Clicks();
		expect(clicks.single('a', 1)).toBe(1);
		expect(clicks.double('b')).toBe(true);
		expect(clicks.single('c', 3)).toBe(1);
		// The same node again is still the repeat it looks like.
		expect(clicks.single('c', 2)).toBe(2);
	});
});

describe('an update under a pair', () => {
	const pair: Selection = { from: 'a', to: 'c', path: ['a', 'b', 'c'] };
	const drawn = (links: [string, string][]) => {
		const next = new DirectedGraph();
		for (const key of ['a', 'c', 'x']) next.addNode(key, { kind: 'entry' });
		for (const [from, to] of links) next.addDirectedEdge(from, to);
		return update(
			pair,
			(node) => next.hasNode(node),
			(from, to) => pathIn(next, from, to),
		);
	};

	it('goes around a removed middle node, or says there is no way', () => {
		const around = drawn([
			['a', 'x'],
			['x', 'c'],
		]);
		expect(around?.path).toEqual(['a', 'x', 'c']);
		expect(brokePath(pair, around)).toBe(false);
		// As when a link type filter takes the only link away.
		const apart = drawn([['a', 'x']]);
		expect(apart).toEqual({ from: 'a', to: 'c', path: null });
		expect(brokePath(pair, apart)).toBe(true);
		expect(brokePath(apart, apart)).toBe(false);
		expect(brokePath(pair, pinned('a'))).toBe(false);
	});
});

describe('a neighbour as the only bridge', () => {
	it('carries a path, being drawn', () => {
		const next = new DirectedGraph();
		next.addNode('a', { kind: 'entry' });
		next.addNode('n', { kind: 'neighbour' });
		next.addNode('b', { kind: 'entry' });
		next.addDirectedEdge('a', 'n');
		next.addDirectedEdge('b', 'n');
		expect(pathIn(next, 'a', 'b')).toEqual(['a', 'n', 'b']);
	});
});

describe('view wiring', () => {
	it('clears pins when the mode changes only', () => {
		const selection = pinned('a');
		expect(afterMode(selection, true, true)).toBe(selection);
		expect(afterMode(selection, true, false)).toBeNull();
		expect(afterMode(selection, false, true)).toBeNull();
	});

	it('takes Escape only when it is for this view', () => {
		const esc = { key: 'Escape', defaultPrevented: false };
		const here = { pinned: true, focusInside: false, leafActive: true, typing: false };
		expect(escapes(esc, here)).toBe(true);
		expect(escapes(esc, { ...here, leafActive: false })).toBe(false);
		expect(escapes(esc, { ...here, leafActive: false, focusInside: true })).toBe(true);
		expect(escapes(esc, { ...here, typing: true })).toBe(false);
		expect(escapes(esc, { ...here, pinned: false })).toBe(false);
		expect(escapes({ ...esc, defaultPrevented: true }, here)).toBe(false);
		expect(escapes({ ...esc, key: 'Enter' }, here)).toBe(false);
	});

	it('cancels a passing message when ended, as on destroy', () => {
		const shown: string[] = [];
		const timers = new Map<number, () => void>();
		let next = 0;
		const notice = new Notice(
			(text) => shown.push(text),
			(callback) => (timers.set(++next, callback), next),
			(timer) => timers.delete(timer),
		);
		notice.stand('base');
		notice.flash('passing');
		notice.flash('newer');
		expect(timers.size).toBe(1);
		notice.end();
		expect(timers.size).toBe(0);
		expect(shown).toEqual(['base', 'passing', 'newer', 'base']);
		notice.end();
		expect(shown).toHaveLength(4);
	});
});
