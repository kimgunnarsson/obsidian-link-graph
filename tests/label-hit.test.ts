import { describe, expect, it } from 'vitest';
import { hitLabel, labelGeometry, screenSize, Rect, textWidths } from '../src/label-hit';

describe('labelGeometry', () => {
	// Core's smallest node, 8 units, on a screen with 2 device pixels to 1.
	const node = { x: 100, y: 50, radius: 4, size: 8 };
	const at = (lift: number, placement: 'right' | 'below', radius = 4) =>
		labelGeometry({ ...node, radius }, 2, 40, lift, placement);

	it('centres a 16 unit font 5 units under the node', () => {
		expect(at(0, 'below')).toEqual({
			x: 100,
			y: 56.5,
			fontSize: 8,
			align: 'center',
			scale: 1,
			rect: { left: 90, top: 54, right: 110, bottom: 66.5 },
		});
	});

	it('moves it down 15 units on hover without growing it, hit area with it', () => {
		const full = at(1, 'below');
		expect(full.y - at(0, 'below').y).toBe(7.5);
		expect(at(0.5, 'below').y - at(0, 'below').y).toBe(3.75);
		expect(full.fontSize).toBe(8);
		expect(full.rect).toMatchObject({ top: 54, bottom: 74 });
	});

	it('grows with the square root of the zoom, offsets too', () => {
		// Zoomed in 4 times: nodes are twice as large on screen.
		const near = at(0, 'below', 8);
		expect(near).toMatchObject({ scale: 4, fontSize: 16, y: 63 });
		expect(at(1, 'below', 8).y - near.y).toBe(15);
	});

	it('or sits to the right', () => {
		expect(at(0, 'right')).toMatchObject({ x: 106.5, y: 46, align: 'left' });
		expect(at(1, 'right').x).toBe(114);
		expect(at(0, 'right').rect).toMatchObject({ left: 104, right: 126.5 });
	});
});

describe('screenSize', () => {
	it('makes the labels’ scale the renderer’s, so names and arrows fade together', () => {
		for (const [fitted, ratio] of [
			[1, 1],
			[0.36, 0.5],
			[1.35, 2.9],
		] as const) {
			// As sigma's scaleSize has it.
			const radius = screenSize(9.95, fitted, 2) / Math.sqrt(ratio);
			const node = { x: 0, y: 0, radius, size: 9.95 };
			expect(labelGeometry(node, 2, 40, 0, 'below').scale).toBeCloseTo(fitted / ratio);
		}
	});
});

describe('hitLabel', () => {
	const rect = (left: number): Rect => ({ left, top: 0, right: left + 10, bottom: 10 });
	const labels: [string, Rect][] = [
		['under', rect(0)],
		['over', rect(5)],
	];

	it('takes the one drawn last, unless another is already highlighted', () => {
		expect(hitLabel({ x: 7, y: 5 }, labels, null)).toBe('over');
		expect(hitLabel({ x: 7, y: 5 }, labels, 'under')).toBe('under');
		expect(hitLabel({ x: 2, y: 5 }, labels, 'over')).toBe('under');
	});

	it('misses outside every label, and with none drawn', () => {
		expect(hitLabel({ x: 7, y: 11 }, labels, null)).toBeNull();
		expect(hitLabel({ x: 7, y: 5 }, [], 'under')).toBeNull();
	});
});

describe('textWidths', () => {
	it('measures each text once for each font', () => {
		let calls = 0;
		const width = textWidths((text) => (calls++, text.length));
		expect([width('abc', 'a'), width('abc', 'a'), width('abc', 'b')]).toEqual([3, 3, 3]);
		expect(calls).toBe(2);
	});
});
