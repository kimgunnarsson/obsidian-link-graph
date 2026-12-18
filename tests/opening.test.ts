import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from '../src/build';
import { Chunks, DEFAULT_FORCES, Forces, Physics } from '../src/forces';
import { layOut, planLayout } from '../src/layout';
import { Extent, FrameLoop, Framing, Gesture, Hover, Approach, Redraw, Ticks } from '../src/motion';
import { DEFAULT_SETTINGS } from '../src/options';
import { createGraphViewClass } from '../src/view';
import { displayGraph, viewOptions } from '../src/view-model';
import { fakeSource, link } from './fake';

vi.mock('obsidian', () => ({
	BasesView: class {},
	ItemView: class {},
	Platform: { isMobile: false },
}));

const nodes = (n: number) =>
	Array.from({ length: n }, (_, i) => ({ key: `n${i}`, label: `n${i}`, kind: 'entry' as const }));
const links = (n: number) =>
	Array.from({ length: n - 1 }, (_, i) => ({ source: `n${i + 1}`, target: `n${i >> 1}` }));
const positions = (graph: ReturnType<typeof layOut>) =>
	graph.mapNodes((key, { x, y }) => [key, x as number, y as number]);

describe('opening a graph', () => {
	beforeEach(() => vi.stubGlobal('window', globalThis));
	afterEach(() => vi.unstubAllGlobals());

	/** A view with stand-ins for the renderer and the clock. */
	const setUp = (reduced = false) => {
		const View = createGraphViewClass({} as never);
		const frames = new Map<number, () => void>();
		let next = 0;
		let now = 0;
		let pace = 0;
		const request = (callback: () => void) => (frames.set(++next, callback), next);
		const cancel = (handle: number) => void frames.delete(handle);
		let following = false;
		const calls: string[] = [];
		const renderer = {
			startFollow: () => void (following = true),
			follow: (settled: boolean) => (settled ? (following = false) : following),
			holdFrame: () => void (following = false),
			setGraph: (_: unknown, _tau: number, follow?: boolean) => void (following ||= !!follow),
			toGraph: (at: { x: number; y: number }) => at,
			releaseFrame: () => {},
			resize: () => {},
			easing: () => false,
			refresh: () => {},
			highlight: () => {},
			restyle: () => {},
			configure: () => {},
			kill: () => {},
		};
		const view = Object.assign(Object.create(View.prototype) as object, {
			renderer: null,
			graph: null,
			mount(this: Record<string, unknown>, graph: unknown, opening: string | null) {
				calls.push(`mount ${opening}`);
				this.graph = graph;
				this.renderer = renderer;
				if (opening) renderer.startFollow();
			},
			notice: { stand: (text: string) => calls.push(text) },
			selection: null,
			recolour: () => {},
			forces: DEFAULT_FORCES,
			physics: null,
			progressive: null,
			moving: null,
			appearing: null,
			job: null,
			reshaping: null,
			chunks: new Chunks(request, cancel, () => (now += pace)),
			ticks: new Ticks(),
			arrows: new Approach(),
			hovering: new Hover(),
			redraw: new Redraw(),
			restyling: new Redraw(),
			around: new Map(),
			lit: new Map(),
			gesture: new Gesture(),
			unfollow: () => {},
			canvas: { removeClasses: () => {}, hasClass: () => true },
			root: {
				win: {
					performance: { now: () => now },
					matchMedia: () => ({ matches: reduced }),
				},
			},
		}) as unknown as {
			graph: ReturnType<typeof layOut>;
			physics: Physics | null;
			loop: FrameLoop;
			chunks: Chunks;
			present(
				plan: ReturnType<typeof planLayout>,
				arrows: boolean,
				message: string,
				opening: 'animate' | 'slices' | null,
			): void;
			abandon(): void;
			frame(): boolean;
		};
		view.loop = new FrameLoop(request, cancel, () => view.frame());
		/** Runs frames `gap` ms apart until none is asked for. */
		const run = (gap: () => number, limit = 5000) => {
			for (let i = 0; i < limit && frames.size > 0; i++) {
				const [handle, callback] = frames.entries().next().value!;
				frames.delete(handle);
				now += gap();
				callback();
			}
		};
		return {
			view,
			frames,
			run,
			calls,
			following: () => following,
			slow: (ms: number) => (pace = ms),
		};
	};

	it.each([16, 33, 250])('animates to the one-shot positions, %i ms a frame', (gap) => {
		const { view, run, frames, following } = setUp();
		const plan = planLayout(nodes(30), links(30));
		view.present(plan, true, '', 'animate');
		const seeded = positions(view.graph);
		run(() => gap);
		expect(positions(view.graph)).not.toEqual(seeded);
		expect(positions(view.graph)).toEqual(positions(layOut(nodes(30), links(30))));
		expect([view.physics!.running, view.loop.running, frames.size]).toEqual([false, false, 0]);
		expect(following()).toBe(false);
	});

	it('redraws a big graph as it is worked out, and ends at the same positions', () => {
		const { view, run, calls, slow, frames } = setUp();
		const plan = planLayout(nodes(40), links(40));
		slow(3);
		const seen: string[] = [];
		view.present(plan, true, 'done', 'slices');
		run(() => {
			seen.push(JSON.stringify(positions(view.graph)));
			return 16;
		});
		expect(new Set(seen).size).toBeGreaterThan(2);
		expect(positions(view.graph)).toEqual(positions(layOut(nodes(40), links(40))));
		expect(calls).toContain('Laying out…');
		expect(calls.at(-1)).toBe('done');
		expect(frames.size).toBe(0);
	});

	it.each(['animate', 'slices'] as const)('leaves no loop when dropped (%s)', (opening) => {
		const { view, run, frames, slow } = setUp();
		slow(3);
		view.present(planLayout(nodes(40), links(40)), true, '', opening);
		run(() => 16, 3);
		view.abandon();
		view.loop.stop();
		expect([view.chunks.running, view.loop.running, frames.size]).toEqual([false, false, 0]);
	});
});

/** The view's own `draw`, over a vault of `count` notes joined as a tree. */
describe('interrupting an opening', () => {
	beforeEach(() => vi.stubGlobal('window', globalThis));
	afterEach(() => vi.unstubAllGlobals());

	const vault = (count: number, extra = false) =>
		build(
			fakeSource(
				Object.fromEntries(
					Array.from({ length: count }, (_, i) => [
						`n${i}.md`,
						{
							links: [
								...(i ? [link(`n${i >> 1}`)] : []),
								...(extra && i === 1 ? [link(`n${count - 1}`)] : []),
							],
						},
					]),
				),
			),
			DEFAULT_SETTINGS,
		);

	const setUp = (count: number, reduced = false) => {
		const host = {
			graph: vault(count),
			version: 1,
			graphs: {
				forView: () => host.graph,
				get version() {
					return host.version;
				},
			},
			buildPending: () => false,
		};
		const View = createGraphViewClass(host as never);
		const frames = new Map<number, () => void>();
		let next = 0;
		let now = 0;
		const request = (callback: () => void) => (frames.set(++next, callback), next);
		const cancel = (handle: number) => void frames.delete(handle);
		let following = false;
		const openings: (string | null)[] = [];
		const renderer = {
			startFollow: () => void (following = true),
			follow: (settled: boolean) => (settled ? (following = false) : following),
			holdFrame: () => void (following = false),
			setGraph: () => {},
			toGraph: (at: { x: number; y: number }) => at,
			easing: () => false,
			refresh: () => {},
			highlight: () => {},
			restyle: () => {},
			configure: () => {},
		};
		const options: Record<string, unknown> = {};
		const view = Object.assign(Object.create(View.prototype) as object, {
			renderer: null,
			graph: null,
			warmed: renderer,
			mount(this: Record<string, unknown>, graph: unknown, opening: string | null) {
				openings.push(opening);
				this.graph = graph;
				this.renderer = renderer;
				if (opening) renderer.startFollow();
			},
			reopen(this: Record<string, unknown>, _: unknown, graph: unknown) {
				openings.push('reopen');
				this.graph = graph;
			},
			update(this: Record<string, unknown>, _: unknown, graph: unknown) {
				openings.push(null);
				this.graph = graph;
			},
			data: { data: Array.from({ length: count }, (_, i) => ({ file: { path: `n${i}.md` } })) },
			config: { get: (key: string) => options[key] },
			saver: { over: (get: unknown) => get, set: () => {} },
			panel: { show: () => {} },
			showMode: () => {},
			schedule: () => {},
			notice: { stand: () => {} },
			recolour: () => {},
			selection: null,
			forces: DEFAULT_FORCES,
			physics: null,
			progressive: null,
			reseed: false,
			moving: null,
			appearing: null,
			job: null,
			reshaping: null,
			input: '',
			shown: '',
			chunks: new Chunks(request, cancel, () => (now += 3)),
			ticks: new Ticks(),
			arrows: new Approach(),
			hovering: new Hover(),
			redraw: new Redraw(),
			restyling: new Redraw(),
			around: new Map(),
			lit: new Map(),
			gesture: new Gesture(),
			unfollow: () => {},
			canvas: { addClass: () => {}, removeClasses: () => {}, hasClass: () => true },
			root: {
				win: {
					performance: { now: () => now },
					matchMedia: () => ({ matches: reduced }),
				},
			},
		}) as unknown as {
			graph: ReturnType<typeof layOut>;
			physics: Physics | null;
			loop: FrameLoop;
			forces: Forces;
			gesture: Gesture;
			draw(): void;
			reshape(): void;
			dragTo(at: { x: number; y: number }, keepCamera: () => void): void;
			frame(): boolean;
		};
		view.loop = new FrameLoop(request, cancel, () => view.frame());
		const run = (limit = 20000) => {
			for (let i = 0; i < limit && frames.size > 0; i++) {
				const [handle, callback] = frames.entries().next().value!;
				frames.delete(handle);
				now += 16;
				callback();
			}
		};
		const expected = (forces = DEFAULT_FORCES) => {
			const display = displayGraph(
				view.graph.nodes(),
				host.graph,
				viewOptions(() => undefined),
			);
			if (display.tooLarge) throw new Error('too large');
			return positions(layOut(display.nodes, display.edges, undefined, forces));
		};
		return { view, host, options, run, expected, openings, following: () => following };
	};

	// Above the live cap, so it is redrawn as it is worked out.
	const BIG = 1001;

	it('starts a big graph over from the seed after a slider moves', () => {
		const { view, options, run, expected, openings } = setUp(BIG);
		view.draw();
		run(12);
		const forces = { ...DEFAULT_FORCES, linkDistance: 100 };
		options.linkDistance = 100;
		view.forces = forces;
		view.reshape();
		view.draw();
		run();
		expect(openings).toEqual(['slices', 'reopen']);
		expect(positions(view.graph)).toEqual(expected(forces));
	}, 30_000);

	it.each([40, BIG])('starts over from the seed when %i notes change', (count) => {
		const { view, host, run, expected, openings } = setUp(count);
		view.draw();
		run(12);
		host.graph = vault(count, true);
		host.version++;
		view.draw();
		run();
		expect(openings).toEqual([count > 1000 ? 'slices' : 'animate', 'reopen']);
		expect(positions(view.graph)).toEqual(expected());
	}, 30_000);

	it('ends an opening where a note is dragged, and stops following', () => {
		const { view, run, following } = setUp(40);
		view.draw();
		run(12);
		expect([view.physics!.opening, following()]).toEqual([true, true]);
		view.gesture.press('n0.md', { x: 0, y: 0 });
		view.dragTo({ x: 500, y: 0 }, () => {});
		expect([view.physics!.opening, view.physics!.running, following()]).toEqual([
			false,
			true,
			false,
		]);
	});

	it('works the layout out first for reduced motion, with no loop', () => {
		const { view, run, expected, openings } = setUp(40, true);
		view.draw();
		run();
		expect(openings).toEqual([null]);
		expect([view.physics, view.loop.running]).toEqual([null, false]);
		expect(positions(view.graph)).toEqual(expected());
	});
});

describe('Framing', () => {
	const span = (half: number): Extent => ({ x: [-half, half], y: [-half, half] });

	it('starts no closer than the least size, and re-aims only now and then', () => {
		const framing = new Framing();
		let half = 10;
		let asked = 0;
		const extent = () => (asked++, span(half));
		expect(framing.step(0, extent, [800, 600]).box).toEqual({ x: [-400, 400], y: [-300, 300] });
		half = 1000;
		for (let now = 16; now < 1000; now += 16) framing.step(now, extent, [800, 600]);
		expect(asked).toBeLessThanOrEqual(5);
	});

	it('eases to the exact extent at rest, and says when it is there', () => {
		const framing = new Framing();
		framing.step(0, () => span(10), [800, 800]);
		const first = framing.step(16, () => span(100), null);
		expect([first.done, first.box.x[1] > 100 && first.box.x[1] < 400]).toEqual([false, true]);
		const last = framing.step(5000, () => span(100), null);
		expect(last.done).toBe(true);
		expect(last.box.x[1]).toBeCloseTo(100);
	});
});
