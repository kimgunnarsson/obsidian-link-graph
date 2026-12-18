import { DEFAULT_FORCES } from '../src/forces';
import { describe, expect, it, vi } from 'vitest';
import { build } from '../src/build';
import { GraphCache } from '../src/graph-cache';
import { layOut } from '../src/layout';
import { DEFAULT_SETTINGS } from '../src/options';
import { registerView } from '../src/register-view';
import { showsViewType } from '../src/base-file';
import { Scheduler } from '../src/scheduler';
import {
	Display,
	displayGraph,
	inputKey,
	modeButton,
	ViewOptions,
	viewOptions,
} from '../src/view-model';
import { fakeSource, link, prop } from './fake';

const graph = build(
	fakeSource({
		'a.md': {
			frontmatter: { aliases: ['Ay'] },
			frontmatterLinks: [prop('up', 'b')],
			links: [link('b'), link('a'), link('ghost'), link('private/s'), link('out')],
		},
		'b.md': { links: [link('a')] },
		'out.md': { links: [link('far')] },
		'far.md': {},
		'private/s.md': { links: [link('a'), link('b')] },
	}),
	{ ...DEFAULT_SETTINGS, exclude: ['private'] },
);
const defaults = viewOptions(() => undefined);
const show = (paths: string[], options: Partial<ViewOptions> = {}, max?: number) => {
	const d = displayGraph(paths, graph, { ...defaults, ...options }, max);
	if (d.tooLarge) throw new Error('too large');
	return {
		nodes: d.nodes.map((n) => `${n.key}:${n.kind}`),
		edges: d.edges.map((e) => `${e.source}>${e.target}`),
		raw: d,
	};
};

describe('viewOptions', () => {
	it('applies defaults, as Bases does not', () => {
		expect(defaults).toEqual({
			rels: [],
			arrows: true,
			neighbours: false,
			unresolved: false,
			clickAction: 'open',
			coreGroups: false,
			colourLinks: false,
			forces: DEFAULT_FORCES,
		});
		expect(viewOptions(() => 'highlight').clickAction).toBe('highlight');
	});

	it('reads values and ignores wrong types', () => {
		const values: Record<string, unknown> = { rels: ['up', 3, ' body '], arrows: 'no' };
		expect(viewOptions((k) => values[k])).toMatchObject({ rels: ['body', 'up'], arrows: true });
	});
});

describe('modeButton', () => {
	it('toggles between the two modes, saying which is on', () => {
		const open = modeButton('open');
		const highlight = modeButton(open.next);
		expect(open).toMatchObject({ active: false, next: 'highlight' });
		expect(open.label).toBe('Highlight mode: off');
		expect(highlight).toMatchObject({ active: true, next: 'open' });
		expect(highlight.label).toBe('Highlight mode: on');
		expect(highlight.icon).not.toBe(open.icon);
	});
});

describe('displayGraph', () => {
	it('joins the entries only, without self-links, one line per direction', () => {
		const { nodes, edges, raw } = show(['b.md', 'a.md']);
		expect(nodes).toEqual(['a.md:entry', 'b.md:entry']);
		expect(edges).toEqual(['a.md>b.md', 'b.md>a.md']);
		expect(raw.nodes[0]!.label).toBe('Ay');
	});

	it('filters by rel', () => {
		expect(show(['a.md', 'b.md'], { rels: ['up'] }).edges).toEqual(['a.md>b.md']);
		expect(show(['a.md', 'b.md'], { rels: ['nothing'] }).edges).toEqual([]);
	});

	it('adds neighbours one hop away, never excluded ones', () => {
		const { nodes, edges } = show(['a.md'], { neighbours: true });
		expect(nodes).toEqual(['a.md:entry', 'b.md:neighbour', 'out.md:neighbour']);
		expect(edges).toContain('a.md>out.md');
		expect(JSON.stringify([nodes, edges])).not.toMatch(/private|far|ghost/);
		expect(show(['a.md'], { neighbours: true, rels: ['up'] }).nodes).toHaveLength(2);
	});

	it('shows unresolved nodes only when asked', () => {
		expect(show(['a.md'], { unresolved: true }).nodes).toEqual([
			'a.md:entry',
			'unresolved:ghost:unresolved',
		]);
	});

	it('draws an excluded entry as a plain node with no links', () => {
		const { nodes, edges, raw } = show(['a.md', 'private/s.md'], {
			neighbours: true,
			unresolved: true,
		});
		expect(nodes).toContain('private/s.md:entry');
		expect(raw.nodes.find((n) => n.key === 'private/s.md')!.label).toBe('s');
		expect(edges.join()).not.toContain('private');
	});

	it('stops at the cap, counting neighbours', () => {
		const over = (paths: string[], neighbours: boolean, max: number): Display =>
			displayGraph(paths, graph, { ...defaults, neighbours }, max);
		expect(over(['a.md', 'b.md'], false, 1)).toEqual({ tooLarge: true, count: 2, entries: 2 });
		expect(over(['a.md'], true, 2)).toEqual({ tooLarge: true, count: 3, entries: 1 });
		expect(over(['a.md'], true, 3).tooLarge).toBe(false);
	});
});

describe('inputKey', () => {
	it('ignores entry order, and changes with entries, options or graph', () => {
		const key = inputKey(['a', 'b'], defaults, 1);
		expect(inputKey(['b', 'a'], defaults, 1)).toBe(key);
		expect(inputKey(['a'], defaults, 1)).not.toBe(key);
		expect(inputKey(['a', 'b'], { ...defaults, arrows: false }, 1)).not.toBe(key);
		expect(inputKey(['a', 'b'], defaults, 2)).not.toBe(key);
	});
});

describe('layOut', () => {
	const positions = (paths: string[]) => {
		const { raw } = show(paths, { neighbours: true, unresolved: true });
		if (raw.tooLarge) return [];
		const laid = layOut(raw.nodes, raw.edges);
		return laid.nodes().map((n) => [n, laid.getNodeAttribute(n, 'x'), laid.getNodeAttribute(n, 'y')]);
	};

	it('gives the same finite positions for the same input', () => {
		const first = positions(['a.md', 'b.md']);
		expect(positions(['b.md', 'a.md'])).toEqual(first);
		expect(first.flatMap((p) => p.slice(1)).every((v) => Number.isFinite(v))).toBe(true);
	});

	it('keeps drawn nodes in place, and puts a new one beside its link', () => {
		const node = (key: string) => ({ key, label: key, kind: 'entry' as const });
		const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
		const edges = keys.slice(1).map((target) => ({ source: 'a', target }));
		const first = layOut(keys.map(node), edges);
		const at = (key: string) => first.getNodeAttributes(key) as { x: number; y: number };
		// Hands over every old attribute, to show that only the position is taken.
		first.setNodeAttribute('b', 'fixed', true);
		const previous = (key: string) => (first.hasNode(key) ? at(key) : undefined);
		const next = layOut(
			[...keys, 'new'].map((key) =>
				key === 'b' ? { key, label: 'Renamed', kind: 'neighbour' as const } : node(key),
			),
			[...edges, { source: 'new', target: 'b' }],
			previous,
		);
		for (const key of keys) {
			expect(next.getNodeAttribute(key, 'x')).toBe(at(key).x);
			expect(next.getNodeAttribute(key, 'y')).toBe(at(key).y);
		}
		expect(Number.isFinite(next.getNodeAttribute('new', 'x'))).toBe(true);
		expect(next.getNodeAttributes('b')).toMatchObject({ label: 'Renamed', kind: 'neighbour' });
		for (const laid of [first, next]) {
			const fixed = laid.filterNodes((n, a) => n !== 'b' && 'fixed' in a);
			expect(fixed).toEqual([]);
		}
		expect(next.hasNodeAttribute('b', 'fixed')).toBe(false);
	});

	it('lays out 3000 nodes in reasonable time', () => {
		const nodes = Array.from({ length: 3000 }, (_, i) => ({
			key: `n${i}`,
			label: `n${i}`,
			kind: 'entry' as const,
		}));
		const edges = nodes.flatMap((n, i) =>
			[1, 37].map((k) => ({ source: n.key, target: `n${(i + k) % 3000}` })),
		);
		const start = performance.now();
		layOut(nodes, edges);
		const took = performance.now() - start;
		process.stdout.write(`layout 3000 nodes: ${took.toFixed(0)} ms\n`);
		expect(took).toBeLessThan(10_000);
	}, 60_000);
});

describe('GraphCache events', () => {
	it('announces stale and fresh, but not a build on demand', () => {
		const cache = new GraphCache(() => graph);
		const events: string[] = [];
		const stop = cache.subscribe((e) => events.push(e));
		cache.get();
		cache.invalidate();
		cache.get();
		cache.refresh();
		expect(events).toEqual(['stale', 'fresh']);
		expect(cache.version).toBe(3);
		const broken = new GraphCache(() => {
			throw new Error('boom');
		});
		const failures: string[] = [];
		broken.subscribe((e) => failures.push(e));
		expect(() => broken.refresh()).toThrow('boom');
		expect(failures).toEqual(['failed']);
		stop();
		cache.invalidate();
		expect(events).toHaveLength(2);
	});
});

describe('registerView', () => {
	it('does not define the view on an app without Bases views', () => {
		const make = vi.fn();
		registerView({}, 'x', make, () => {});
		expect(make).not.toHaveBeenCalled();
	});

	it('is quiet when Bases is off, and logs a failure', () => {
		const log = vi.fn();
		const registration = () => ({ name: 'Graph', icon: 'x', factory: vi.fn() });
		registerView({ registerBasesView: () => false }, 'x', registration, log);
		expect(log).not.toHaveBeenCalled();
		const fail = () => {
			throw new Error('taken');
		};
		registerView({ registerBasesView: fail }, 'x', registration, log);
		expect(log).toHaveBeenCalledOnce();
	});
});

describe('one build per change', () => {
	it('has an open view wait for the scheduler', async () => {
		vi.useFakeTimers();
		let builds = 0;
		const cache = new GraphCache(() => {
			builds++;
			return graph;
		});
		const scheduler = new Scheduler({
			waitMs: () => 2000,
			outputPaths: () => ['g.json'],
			writesHere: () => true,
			rebuild: async () => {
				cache.refresh();
				return 'written';
			},
			refreshViews: () => {},
			invalidate: () => cache.invalidate(),
			notify: () => {},
			logError: () => {},
			setTimer: (callback, ms) => setTimeout(callback, ms) as unknown as number,
			clearTimer: (id) => clearTimeout(id),
		});
		const view = () => cache.forView(scheduler.pending);

		scheduler.start();
		expect(view()).toBeNull();
		await vi.advanceTimersByTimeAsync(2000);
		scheduler.changed('a.md');
		expect(view()).toBe(graph);
		await vi.advanceTimersByTimeAsync(2000);
		view();
		expect(builds).toBe(2);

		// A change in link resolution alone schedules nothing, so the view builds.
		scheduler.resolved();
		view();
		expect(builds).toBe(3);
		vi.useRealTimers();
	});
});

describe('showsViewType', () => {
	const base = { views: [{ type: 'table', name: 'T' }, { type: 'g', name: 'Graph' }] };

	it('looks at the named view, else the first', () => {
		expect(showsViewType(base, 'Graph', 'g')).toBe(true);
		expect(showsViewType(base, 'T', 'g')).toBe(false);
		expect(showsViewType(base, undefined, 'g')).toBe(false);
		expect(showsViewType(null, 'Graph', 'g')).toBe(false);
	});
});
