import { describe, expect, it } from 'vitest';
import { Lit, Layer, SLOTS, Slots } from '../src/highlight';
import { Hover, stance } from '../src/motion';

const lit = (focus: string[], nodes: string[], edges: string[] = []): Lit => ({
	focus: new Set(focus),
	nodes: new Set(nodes),
	edges: new Set(edges),
});
const a = lit(['a'], ['a', 'b'], ['ab']);
const c = lit(['c'], ['c', 'b'], ['cb']);
const layer = (key: string, weight: number, what: Lit): Layer => ({ key, weight, lit: what });

describe('Slots', () => {
	it('stands every node as stance() does', () => {
		const slots = new Slots();
		const layers = [layer('a', 0.75, a), layer('c', 0.5, c)];
		slots.update(layers);
		for (const node of ['a', 'b', 'c', 'd']) {
			const expected = stance(
				layers.map(({ key, weight }) => [key, weight]),
				(key) => (key === 'a' ? a : c).focus.has(node),
				(key) => (key === 'a' ? a : c).nodes.has(node),
			);
			expect(slots.stance(slots.nodes.get(node) ?? 0)).toEqual(expected);
		}
	});

	it('gives only what changed bits, and nothing when only weights move', () => {
		const slots = new Slots();
		expect(slots.update([layer('a', 0, a)])).toEqual({ nodes: ['a', 'b'], edges: ['ab'] });
		expect(Slots.member(slots.nodes.get('b')!)).toBe(true);
		expect(slots.update([layer('a', 0.5, a)])).toBeNull();
		expect(slots.weights[0]).toBe(0.5);
		const next = slots.update([layer('a', 0.4, a), layer('c', 0.1, c)])!;
		expect(next.nodes.sort()).toEqual(['b', 'c']);
		expect(next.edges).toEqual(['cb']);
		const gone = slots.update([layer('c', 1, c)])!;
		expect(gone.nodes.sort()).toEqual(['a', 'b']);
		expect(slots.nodes.has('a')).toBe(false);
	});

	it('takes up a layer whose members changed', () => {
		const slots = new Slots();
		slots.update([layer('g', 1, a)]);
		// b is in both, so it stays as it was.
		expect(slots.update([layer('g', 1, c)])!.nodes.sort()).toEqual(['a', 'c']);
	});

	it('keeps the strongest when there are more than it can tell apart', () => {
		const slots = new Slots();
		const layers = Array.from({ length: SLOTS + 2 }, (_, i) =>
			layer(`${i}`, (i + 1) / 100, lit([`n${i}`], [`n${i}`])),
		);
		slots.update(layers);
		expect([slots.nodes.has('n0'), slots.nodes.has('n1'), slots.nodes.has('n2')]).toEqual([
			false,
			false,
			true,
		]);
		// What has no slot still fades the rest.
		expect(slots.all).toBeCloseTo(0.55);
		slots.reset();
		expect([slots.all, slots.nodes.size]).toEqual([0, 0]);
	});

	const single = (i: number, weight: number, reserved = false): Layer => ({
		...layer(`${i}`, weight, lits[i]!),
		reserved,
	});
	const lits = Array.from({ length: 14 }, (_, i) => lit([`n${i}`], [`n${i}`]));

	it('always lights what is hovered, through a sweep over many nodes', () => {
		const slots = new Slots();
		const hover = new Hover();
		for (let i = 0; i < lits.length; i++) {
			// Each is left long before it has faded.
			hover.to(`${i}`, i * 16, 80);
			const now = i * 16 + 8;
			slots.update(
				hover.weights(now).map(([key, weight]) => single(Number(key), weight, key === hover.current)),
			);
			const bits = slots.nodes.get(`n${i}`) ?? 0;
			expect(Slots.member(bits)).toBe(true);
			expect(slots.stance(bits).focus).toBeGreaterThan(0);
		}
	});

	it('makes way for a stronger layer by dropping the weakest', () => {
		const slots = new Slots();
		const held = Array.from({ length: SLOTS }, (_, i) => single(i, (i + 2) / 100));
		slots.update(held);
		slots.update([...held, single(8, 0.5)]);
		expect([slots.nodes.has('n0'), slots.nodes.has('n1'), slots.nodes.has('n8')]).toEqual([
			false,
			true,
			true,
		]);
		// One weaker than all of them waits, and nothing changes.
		expect(slots.update([...held, single(8, 0.5), single(9, 0.001)])).toBeNull();
	});

	it('keeps what is hovered and what is pinned, however faint', () => {
		const slots = new Slots();
		const held = Array.from({ length: SLOTS }, (_, i) => single(i, 0.5 + i / 100));
		slots.update(held);
		const pinned = single(8, 0.001, true);
		const hovered = single(9, 0, true);
		slots.update([...held, pinned, hovered]);
		expect([slots.nodes.has('n8'), slots.nodes.has('n9')]).toEqual([true, true]);
		expect([slots.nodes.has('n0'), slots.nodes.has('n1')]).toEqual([false, false]);
		// And stronger newcomers do not push them out.
		slots.update([...held, pinned, hovered, single(10, 0.9), single(11, 0.9)]);
		expect([slots.nodes.has('n8'), slots.nodes.has('n9')]).toEqual([true, true]);
	});
});
