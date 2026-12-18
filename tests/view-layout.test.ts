import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chunks, DEFAULT_FORCES, Physics } from '../src/forces';
import { layOut, planLayout } from '../src/layout';
import { Approach, Gesture, Hover, Redraw, Ticks } from '../src/motion';
import { createGraphViewClass } from '../src/view';

vi.mock('obsidian', () => ({
	BasesView: class {},
	ItemView: class {},
	Platform: { isMobile: false },
}));

/** The view's own handling of the live layout, with a stand-in for the renderer. */
describe('view and layout', () => {
	beforeEach(() => vi.stubGlobal('window', globalThis));
	afterEach(() => vi.unstubAllGlobals());

	const setUp = () => {
		const keys = ['a', 'b', 'c', 'd'];
		const graph = layOut(
			keys.map((key) => ({ key, label: key, kind: 'entry' as const })),
			keys.slice(1).map((target) => ({ source: 'a', target })),
		);
		const View = createGraphViewClass({} as never);
		let now = 0;
		let frames = 0;
		const view = Object.assign(Object.create(View.prototype) as object, {
			graph,
			renderer: {
				holdFrame: () => {},
				easing: () => false,
				follow: () => false,
				refresh: () => {},
				highlight: () => {},
				restyle: () => {},
				configure: () => {},
			},
			notice: { stand: () => {} },
			selection: null,
			// The new drawing takes the old one's place, without easing.
			update(this: { graph: unknown }, _: unknown, next: unknown) {
				this.graph = next;
			},
			recolour: () => {},
			forces: { ...DEFAULT_FORCES, linkDistance: 60 },
			physics: null,
			moving: null,
			appearing: null,
			job: null,
			reshaping: null,
			chunks: new Chunks(
				() => 0,
				() => {},
				() => 0,
			),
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
			coloured: '',
			loop: { start: () => {} },
			root: {
				win: {
					performance: { now: () => now },
					matchMedia: () => ({ matches: false }),
				},
			},
		}) as unknown as {
			physics: Physics | null;
			reshape(): void;
			drop(node: string | null): void;
			frame(): boolean;
			graph: typeof graph;
			chunks: Chunks;
			present(plan: ReturnType<typeof planLayout>, arrows: boolean, message: string): void;
			failed(error: unknown): void;
		};
		const toRest = () => {
			while (view.frame() && frames < 2000) {
				now += 20;
				frames++;
			}
			return frames;
		};
		return { view, graph, toRest };
	};

	it('stops after a reheat with nothing held', () => {
		const { view, graph, toRest } = setUp();
		const before = graph.getNodeAttribute('b', 'x') as number;
		view.reshape();
		expect(toRest()).toBeLessThan(300);
		expect(view.physics!.running).toBe(false);
		expect(graph.getNodeAttribute('b', 'x')).not.toBe(before);
	});

	it('comes to rest after a drop, whatever was held', () => {
		const { view, toRest } = setUp();
		view.reshape();
		view.physics!.hold('a', { x: 500, y: 0 });
		view.drop('a');
		expect(toRest()).toBeLessThan(300);
		expect(view.physics!.running).toBe(false);
	});

	it('holds old notes through motion carried over an update, then lets them move', () => {
		const { view, graph, toRest } = setUp();
		const keys = ['a', 'b', 'c', 'd', 'e'];
		const plan = planLayout(
			keys.map((key) => ({ key, label: key, kind: 'entry' as const })),
			keys.slice(1).map((target) => ({ source: 'a', target })),
			(key) =>
				graph.hasNode(key)
					? (graph.getNodeAttributes(key) as { x: number; y: number })
					: undefined,
		);
		plan.work(() => false);
		const at = () => ['a', 'b', 'c', 'd'].map((key) => view.graph.getNodeAttribute(key, 'x'));
		const before = at();
		view.reshape();
		view.present(plan, true, '');
		toRest();
		expect(at()).toEqual(before);
		view.reshape();
		toRest();
		expect(at()).not.toEqual(before);
	});

	it('takes down "Laying out…" when a later slice throws', () => {
		const { view } = setUp();
		const lines: string[] = [];
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const frames: (() => void)[] = [];
		let slices = 0;
		Object.assign(view, {
			chunks: new Chunks(
				(callback) => frames.push(callback),
				() => {},
				() => 0,
			),
			notice: { stand: (text: string) => lines.push(text) },
			showMessage: (text: string) => lines.push(text),
		});
		lines.push('Laying out…');
		view.chunks.run(
			() => {
				if (++slices === 2) throw new Error('boom');
				return false;
			},
			() => {},
			(error) => view.failed(error),
		);
		frames.shift()!();
		expect(lines.at(-1)).toBe('The graph could not be drawn here. See the developer console.');
		expect([frames.length, view.chunks.running]).toEqual([0, false]);
		expect(logged).toHaveBeenCalledTimes(1);
		logged.mockRestore();
	});

	/** What `showMessage` itself reaches for. */
	const messaging = (view: object, lines: string[]) => {
		const kill = vi.fn();
		Object.assign(view, {
			renderer: null,
			warmed: null,
			notice: { stand: (text: string) => lines.push(text) },
			gesture: new Gesture(),
			panel: { close: () => {} },
			legend: { hide: () => {} },
			controls: { hide: () => {} },
		});
		return { kill, warm: () => Object.assign(view, { warmed: { kill } }) };
	};

	it('kills the renderer set up ahead when drawing then throws', () => {
		const { view } = setUp();
		const lines: string[] = [];
		const { kill, warm } = messaging(view, lines);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const frames: (() => void)[] = [];
		Object.assign(view, {
			chunks: new Chunks(
				(callback) => frames.push(callback),
				() => {},
				() => 0,
			),
		});
		let slices = 0;
		view.chunks.run(
			() => {
				if (++slices > 1) throw new Error('shader');
				warm();
				return false;
			},
			() => {},
			(error) => view.failed(error),
		);
		frames.shift()!();
		expect(kill).toHaveBeenCalledTimes(1);
		expect(lines).toEqual(['The graph could not be drawn here. See the developer console.']);
		logged.mockRestore();
	});

	it('says that the graphics context was lost, and draws afresh on the next change', () => {
		const { view } = setUp();
		const lines: string[] = [];
		const { kill, warm } = messaging(view, lines);
		warm();
		const lost = view as unknown as { contextLost(): void; shown: string };
		lost.shown = 'the last drawing';
		lost.contextLost();
		expect(lines.at(-1)).toBe(
			'The graph view lost its graphics context. Reopen the view to restore it.',
		);
		expect([kill.mock.calls.length, lost.shown]).toEqual([1, '']);
	});
});
