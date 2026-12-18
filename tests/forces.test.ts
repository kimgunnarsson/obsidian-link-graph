import { describe, expect, it, vi } from 'vitest';
import {
	Chunks,
	curve,
	DEFAULT_FORCES,
	Forces,
	Physics,
	readForces,
	repulsion,
	SAVE_MS,
	Saver,
	sameForces,
	settleTicks,
} from '../src/forces';
import { layOut, planLayout } from '../src/layout';
import type { DisplayEdge, DisplayNode } from '../src/view-model';

const keys = Array.from({ length: 12 }, (_, i) => `n${String(i).padStart(2, '0')}`);
const nodes: DisplayNode[] = keys.map((key) => ({ key, label: key, kind: 'entry' }));
const edges: DisplayEdge[] = keys.slice(1).map((target, i) => ({
	source: keys[Math.floor(i / 2)]!,
	target,
}));
const make = (forces: Forces = DEFAULT_FORCES) =>
	new Physics(
		keys.map((key) => ({ key })),
		edges,
		forces,
	);
const all = (physics: Physics) => keys.map((key) => physics.at(key)!);
/** The mean distance from the middle. */
const spread = (physics: Physics) =>
	all(physics).reduce((sum, { x, y }) => sum + Math.hypot(x, y), 0) / keys.length;
const settled = (forces?: Forces) => {
	const physics = make(forces);
	physics.settle(300);
	return physics;
};

describe('mappings', () => {
	it('follows core’s curve for the centre and link sliders', () => {
		expect([0, 1].map(curve)).toEqual([0, 1]);
		expect(curve(DEFAULT_FORCES.centerStrength)).toBeCloseTo(0.1, 10);
		expect(curve(0.5)).toBeCloseTo(0.0909, 4);
	});

	it('cubes the repel slider, never weaker than 1', () => {
		expect([0, 0.5, 5, 10, 20].map(repulsion)).toEqual([-1, -1, -125, -1000, -8000]);
	});

	it('takes fewer ticks for big graphs', () => {
		expect([10, 1000, 2000, 3000, 100_000].map(settleTicks)).toEqual([
			300, 300, 150, 100, 60,
		]);
	});
});

describe('config', () => {
	it('has core’s defaults where nothing, or nonsense, is saved', () => {
		const core = {
			centerStrength: 0.518713248970312,
			repelStrength: 10,
			linkStrength: 1,
			linkDistance: 250,
		};
		expect(DEFAULT_FORCES).toEqual(core);
		expect(readForces(() => 'much')).toEqual(core);
		expect(readForces(() => NaN)).toEqual(core);
	});

	it('keeps saved values within the sliders’ ranges', () => {
		const saved: Record<string, number> = {
			centerStrength: 2,
			repelStrength: -1,
			linkStrength: 0.5,
			linkDistance: 9000,
		};
		const read = readForces((key) => saved[key]);
		expect(read).toEqual({
			centerStrength: 1,
			repelStrength: 0,
			linkStrength: 0.5,
			linkDistance: 500,
		});
		expect(sameForces(read, { ...read })).toBe(true);
		expect(sameForces(read, DEFAULT_FORCES)).toBe(false);
	});
});

describe('Physics', () => {
	it('settles the same input in the same way', () => {
		expect(all(settled())).toEqual(all(settled()));
		const laid = () => {
			const graph = layOut(nodes, edges);
			return keys.map((key) => graph.getNodeAttributes(key));
		};
		expect(laid()).toEqual(laid());
	});

	it('spreads by the sliders, in world units', () => {
		const base = spread(settled());
		expect(spread(settled({ ...DEFAULT_FORCES, repelStrength: 20 }))).toBeGreaterThan(base);
		expect(spread(settled({ ...DEFAULT_FORCES, linkDistance: 30 }))).toBeLessThan(base);
		expect(spread(settled({ ...DEFAULT_FORCES, centerStrength: 1 }))).toBeLessThan(base);
		const [a, b] = [settled().at('n00')!, settled().at('n01')!];
		expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(120);
	});

	it('is still until reheated, then stops after core’s 248 ticks', () => {
		const physics = settled();
		expect(physics.running).toBe(false);
		const before = all(physics);
		physics.step(10);
		expect(all(physics)).toEqual(before);
		physics.set({ ...DEFAULT_FORCES, linkDistance: 30 });
		physics.reheat();
		expect(physics.alpha).toBe(0.3);
		let ticks = 0;
		while (physics.running) {
			physics.step(1);
			ticks++;
		}
		expect(ticks).toBe(248);
		expect(all(physics)).not.toEqual(before);
	});

	it('pins a dragged node while the rest follows, and lets go on release', () => {
		const physics = settled();
		const other = physics.at('n01')!;
		physics.hold('n00', { x: 2000, y: 0 });
		physics.step(500);
		// Held, so it stays lively however long.
		expect(physics.running).toBe(true);
		expect(physics.at('n00')).toEqual({ x: 2000, y: 0 });
		expect(physics.at('n01')!.x).toBeGreaterThan(other.x);
		physics.fix('n00', { x: 1500, y: 10 });
		physics.step(1);
		expect(physics.at('n00')).toEqual({ x: 1500, y: 10 });
		physics.release('n00');
		physics.step(Infinity);
		expect(physics.running).toBe(false);
		expect(physics.at('n00')!.x).toBeLessThan(1500);
	});

	it('does not run to rest while a node is held', () => {
		const physics = settled();
		physics.hold('n00', { x: 0, y: 0 });
		physics.step(100);
		expect(physics.alpha).toBeGreaterThan(0.29);
	});

	it('leaves pinned nodes where they are in a layout', () => {
		const physics = new Physics(
			keys.map((key, i) => ({ key, x: i * 100, y: 0 })),
			edges,
			DEFAULT_FORCES,
		);
		physics.fix('n03');
		physics.settle(300);
		expect(physics.at('n03')).toEqual({ x: 300, y: 0 });
		expect(physics.at('n04')).not.toEqual({ x: 400, y: 0 });
	});
});

const positions = (graph: ReturnType<typeof layOut>) =>
	keys.map((key) => {
		const { x, y } = graph.getNodeAttributes(key) as { x: number; y: number };
		return { x, y };
	});

describe('layOut order', () => {
	it('does not depend on the order of the input', () => {
		const shuffle = <T>(list: T[]) =>
			list.map((_, i) => list[(i * 5 + 3) % list.length]!);
		const base = positions(layOut(nodes, edges));
		expect(positions(layOut([...nodes].reverse(), [...edges].reverse()))).toEqual(base);
		expect(positions(layOut(shuffle(nodes), shuffle(edges)))).toEqual(base);
	});
});

describe('a data update', () => {
	const before = layOut(nodes.slice(0, 11), edges.slice(0, 10));
	const at = (key: string) =>
		before.hasNode(key) ? (before.getNodeAttributes(key) as { x: number; y: number }) : undefined;

	it('takes few ticks, and none when nothing is new', () => {
		expect(planLayout(nodes, edges).ticks).toBe(300);
		expect(planLayout(nodes, edges, at).ticks).toBe(60);
		expect(planLayout(nodes.slice(0, 11), edges.slice(0, 10), at).ticks).toBe(0);
	});

	it('leaves held nodes where they are now, even if moved since the plan', () => {
		const plan = planLayout(nodes, edges, at);
		plan.work(() => false);
		const moved = plan.finish((key) => (key === 'n00' ? { x: 1, y: 2 } : at(key)));
		expect(moved.getNodeAttributes('n00')).toMatchObject({ x: 1, y: 2 });
		expect(moved.getNodeAttributes('n01')).toMatchObject(at('n01')!);
		expect(Number.isFinite(moved.getNodeAttribute('n11', 'x'))).toBe(true);
	});

	it('lets pins go once live motion rests, and at once for a drag', () => {
		const make = () => {
			const physics = new Physics(
				keys.map((key, i) => ({ key, x: i * 100, y: 0 })),
				edges,
				DEFAULT_FORCES,
			);
			physics.fix('n03');
			return physics;
		};
		const resting = make();
		resting.reheat();
		resting.step(10);
		expect(resting.at('n03')).toEqual({ x: 300, y: 0 });
		resting.step(Infinity);
		resting.reheat();
		resting.step(Infinity);
		expect(resting.at('n03')).not.toEqual({ x: 300, y: 0 });
		const dragged = make();
		dragged.hold('n00', { x: 0, y: 500 });
		dragged.step(10);
		expect(dragged.at('n03')).not.toEqual({ x: 300, y: 0 });
	});

	it('lets its pins go once settled', () => {
		const physics = new Physics(
			keys.map((key, i) => ({ key, x: i * 100, y: 0 })),
			edges,
			DEFAULT_FORCES,
		);
		physics.fix('n03');
		physics.settle(60);
		physics.reheat();
		physics.step(Infinity);
		expect(physics.at('n03')).not.toEqual({ x: 300, y: 0 });
	});
});

const fail = (error: unknown) => {
	throw error;
};

describe('chunked layout', () => {
	const frames = () => {
		const queue = new Map<number, () => void>();
		let id = 0;
		let now = 0;
		const chunks = new Chunks(
			(callback) => (queue.set(++id, callback), id),
			(handle) => void queue.delete(handle),
			// Each look at the clock costs more than a slice: one tick a frame.
			() => (now += 10),
		);
		const run = () => {
			let count = 0;
			for (; queue.size > 0; count++) {
				const [handle, callback] = [...queue][0]!;
				queue.delete(handle);
				callback();
			}
			return count;
		};
		return { queue, chunks, run };
	};

	it('gives what one go gives, however it is cut up', () => {
		const { chunks, run } = frames();
		const plan = planLayout(nodes, edges);
		let done = 0;
		chunks.run(plan.work, () => done++, fail);
		expect([chunks.running, done]).toEqual([true, 0]);
		expect(run()).toBeGreaterThan(100);
		expect([chunks.running, done]).toEqual([false, 1]);
		expect(positions(plan.finish())).toEqual(positions(layOut(nodes, edges)));
	});

	it('leaves nothing running when cancelled or replaced', () => {
		const { queue, chunks } = frames();
		let done = 0;
		chunks.run(planLayout(nodes, edges).work, () => done++, fail);
		chunks.run(planLayout(nodes, edges).work, () => done++, fail);
		expect(queue.size).toBe(1);
		chunks.cancel();
		expect([queue.size, chunks.running, done]).toEqual([0, false, 0]);
	});

	it('stops at a slice that throws, reporting it once', () => {
		const { queue, chunks, run } = frames();
		const failed = vi.fn();
		let slices = 0;
		let done = 0;
		const boom = new Error('boom');
		chunks.run(
			() => {
				if (++slices === 3) throw boom;
				return false;
			},
			() => done++,
			failed,
		);
		run();
		expect([slices, done, queue.size, chunks.running]).toEqual([3, 0, 0, false]);
		expect(failed.mock.calls).toEqual([[boom]]);
	});

	it('finishes small work at once', () => {
		const { queue, chunks } = frames();
		let done = 0;
		chunks.run(
			() => true,
			() => done++,
			fail,
		);
		expect([queue.size, done]).toEqual([0, 1]);
	});
});

describe('Saver', () => {
	const setUp = () => {
		vi.useFakeTimers();
		const writes: [string, number][] = [];
		const saver = new Saver(
			(key, value) => writes.push([key, value]),
			(callback) => setTimeout(callback, SAVE_MS) as unknown as number,
			(timer) => clearTimeout(timer),
		);
		return { writes, saver };
	};

	it('writes once, after the slider has rested', () => {
		const { writes, saver } = setUp();
		for (let value = 1; value <= 60; value++) {
			saver.set('repelStrength', value / 10);
			vi.advanceTimersByTime(16);
		}
		expect(writes).toEqual([]);
		// Meanwhile the view reads what the slider says, not what is saved.
		const get = saver.over(() => 10);
		expect([get('repelStrength'), get('linkDistance')]).toEqual([6, 10]);
		vi.advanceTimersByTime(SAVE_MS);
		expect(writes).toEqual([['repelStrength', 6]]);
		expect(saver.over(() => 10)('repelStrength')).toBe(10);
		vi.useRealTimers();
	});

	it('writes at once when flushed, and not again', () => {
		const { writes, saver } = setUp();
		saver.set('linkDistance', 90);
		saver.set('centerStrength', 0);
		saver.flush();
		expect(writes).toEqual([
			['linkDistance', 90],
			['centerStrength', 0],
		]);
		vi.advanceTimersByTime(SAVE_MS * 2);
		saver.flush();
		expect(writes).toHaveLength(2);
		expect(vi.getTimerCount()).toBe(0);
		vi.useRealTimers();
	});
});
