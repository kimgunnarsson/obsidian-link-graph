import { describe, expect, it } from 'vitest';
import {
	easeOut,
	FrameLoop,
	Gesture,
	Hover,
	Approach,
	HOVER_TAU_MS,
	labelAlpha,
	arrowAlpha,
	textAlpha,
	isDrag,
	mix,
	nodeSize,
	coreScale,
	Sizing,
	Ticks,
	followPointer,
	paneScale,
	normaliseColour,
	parseColour,
	Redraw,
	stance,
	Tween,
	contrast,
	readable,
} from '../src/motion';

describe('easing and colour', () => {
	it('runs from 0 to 1 and no further', () => {
		for (const ease of [easeOut]) {
			expect([ease(-1), ease(0), ease(1), ease(2)]).toEqual([0, 0, 1, 1]);
		}
		expect(easeOut(0.5)).toBeGreaterThan(0.5);
	});

	it('mixes computed colours', () => {
		expect(mix('rgb(0, 0, 0)', 'rgb(200, 100, 50)', 0.5)).toBe('rgb(100, 50, 25)');
		expect(mix('rgba(0, 0, 0, 0)', 'rgb(0, 0, 0)', 0.5)).toBe('rgba(0, 0, 0, 0.5)');
		expect(parseColour('color(srgb 1 0 0 / 0.5)')).toEqual([255, 0, 0, 0.5]);
		expect(mix('red', 'blue', 0.2)).toBe('red');
		expect(mix('red', 'blue', 0.8)).toBe('blue');
	});
});

describe('Tween', () => {
	it('eases in and out from wherever it is', () => {
		const tween = new Tween();
		tween.to(1, 0, 150);
		const half = tween.value(75);
		expect(half).toBeGreaterThan(0.5);
		expect(tween.done(149)).toBe(false);
		expect(tween.value(150)).toBe(1);
		tween.to(1, 0, 150);
		tween.to(0, 0, 150);
		expect(tween.value(150)).toBe(0);
	});

	it('turns round part way, taking less time, and jumps with no duration', () => {
		const tween = new Tween();
		tween.to(1, 0, 150);
		const at = tween.value(30);
		tween.to(0, 30, 150);
		expect(tween.value(30)).toBeCloseTo(at);
		expect(tween.done(30 + 150 * at)).toBe(true);
		tween.to(1, 200, 0);
		expect(tween.value(200)).toBe(1);
	});
});

describe('FrameLoop', () => {
	const fakeFrames = () => {
		const queue = new Map<number, () => void>();
		let id = 0;
		return {
			queue,
			request: (callback: () => void) => {
				queue.set(++id, callback);
				return id;
			},
			cancel: (handle: number) => void queue.delete(handle),
			tick: () => {
				const due = [...queue.values()];
				queue.clear();
				for (const callback of due) callback();
			},
		};
	};

	it('asks for no more frames once there is nothing to do', () => {
		const { queue, request, cancel, tick } = fakeFrames();
		let left = 3;
		const loop = new FrameLoop(request, cancel, () => --left > 0);
		loop.start();
		loop.start();
		expect(queue.size).toBe(1);
		for (let i = 0; i < 10; i++) tick();
		expect([loop.frames, loop.running, queue.size]).toEqual([3, false, 0]);
	});

	it('cancels on stop and stays stopped', () => {
		const { queue, request, cancel } = fakeFrames();
		const loop = new FrameLoop(request, cancel, () => true);
		loop.start();
		loop.stop();
		loop.start();
		expect(queue.size).toBe(0);
	});
});

describe('drag, sizes and labels', () => {
	it('tells a click from a drag', () => {
		expect(isDrag({ x: 0, y: 0 }, { x: 2, y: 2 })).toBe(false);
		expect(isDrag({ x: 0, y: 0 }, { x: 4, y: 0 })).toBe(true);
	});

	it('sizes nodes as the core graph does, growing a little with links', () => {
		expect([0, 4, 10_000].map((degree) => nodeSize(degree))).toEqual([8, 8, 16]);
		expect(nodeSize(10)).toBeCloseTo(9.95);
	});

});

describe('Redraw', () => {
	it('asks once when a hover changes with no duration, and once to clear it', () => {
		const redraw = new Redraw();
		const tween = new Tween();
		const frame = (node: string | null) =>
			redraw.due(!tween.done(0), `${node}|${tween.goal}`);
		tween.to(1, 0, 0);
		expect([tween.value(0), frame('a'), frame('a')]).toEqual([1, true, false]);
		tween.to(0, 0, 0);
		expect([tween.value(0), frame('a'), frame('a')]).toEqual([0, true, false]);
	});

	it('asks while fading and once after', () => {
		const redraw = new Redraw();
		const seen = [true, true, false, false].map((active) => redraw.due(active, ''));
		expect(seen).toEqual([true, true, true, false]);
	});
});

describe('Gesture', () => {
	const at = (x: number) => ({ x, y: 0 });

	it('is a click until it moves far enough', () => {
		const gesture = new Gesture();
		gesture.press('a', at(0));
		expect(gesture.move(at(2))).toBe('held');
		expect(gesture.release()).toBeNull();
		expect(gesture.opens(1)).toBe(true);
		expect(gesture.opens(2)).toBe(false);
		expect(gesture.move(at(50))).toBe('free');
	});

	it('drags, and does not open after', () => {
		const gesture = new Gesture();
		gesture.press('a', at(0));
		expect([gesture.move(at(9)), gesture.move(at(10))]).toEqual(['start', 'drag']);
		expect(gesture.release()).toBe('a');
		expect(gesture.opens(1)).toBe(false);
	});

	it('keeps the camera still after a drag is ended under the finger', () => {
		const gesture = new Gesture();
		gesture.press('a', at(0));
		gesture.move(at(9));
		expect(gesture.cancel()).toBe('a');
		expect(gesture.move(at(20))).toBe('held');
		expect(gesture.release()).toBeNull();
		expect(gesture.move(at(30))).toBe('free');
		gesture.press(null, at(0));
		expect(gesture.move(at(30))).toBe('free');
	});
});

describe('colours from themes', () => {
	const paint = (colour: string) =>
		colour.startsWith('color-mix(')
			? [128, 0, 128, 255]
			: colour === 'clear'
				? [0, 0, 0, 0]
				: null;

	it('turns what the browser can paint into rgb, and falls back otherwise', () => {
		const mixed = 'color-mix(in srgb, red, blue)';
		expect(normaliseColour(mixed, 'rgb(1, 2, 3)', paint)).toBe('rgb(128, 0, 128)');
		expect(normaliseColour('clear', 'rgb(1, 2, 3)', paint)).toBe('rgba(0, 0, 0, 0)');
		expect(normaliseColour('nonsense', 'rgb(1, 2, 3)', paint)).toBe('rgb(1, 2, 3)');
	});

	it('reads alpha, and leaves unknown syntax to switch over', () => {
		expect(parseColour('color(srgb 0 0 1)')).toEqual([0, 0, 255, 1]);
		expect(parseColour('oklch(0.5 0.1 200)')).toBeNull();
		expect(mix('oklch(0.5 0.1 200)', 'rgb(0, 0, 0)', 0.9)).toBe('rgb(0, 0, 0)');
		for (let i = 0; i < 1100; i++) parseColour(`rgb(${i}, 0, 0)`);
		expect(parseColour('rgb(1, 0, 0)')).toEqual([1, 0, 0, 1]);
	});
});


describe('Approach', () => {
	const run = (rate: number, ms: number) => {
		const value = new Approach();
		value.to(1, 0, HOVER_TAU_MS);
		const frames = Math.round((ms * rate) / 1000);
		for (let i = 1; i < frames; i++) value.value((i * 1000) / rate);
		return value.value(ms);
	};

	it('moves the same at 60 and 120 frames a second', () => {
		for (const ms of [50, 100, 250]) {
			expect(run(60, ms)).toBeCloseTo(run(120, ms), 10);
			expect(run(120, ms)).toBeCloseTo(1 - Math.exp(-ms / HOVER_TAU_MS), 10);
		}
	});

	it('turns back from where it is, and arrives', () => {
		const value = new Approach();
		value.to(1, 0, HOVER_TAU_MS);
		const mid = value.value(100);
		value.to(0, 100, HOVER_TAU_MS);
		expect(value.value(100)).toBe(mid);
		expect(value.value(100 + HOVER_TAU_MS)).toBeCloseTo(mid / Math.E);
		expect(value.done(150)).toBe(false);
		expect(value.done(1000)).toBe(true);
		expect(value.value(1000)).toBe(0);
	});
});

describe('arrowAlpha', () => {
	it('follows the zoom up to a half', () => {
		expect([0.2, 0.3, 0.8, 4].map((scale) => arrowAlpha(scale))).toEqual([0, 0, 0.5, 0.5]);
		expect(arrowAlpha(0.5)).toBeCloseTo(0.2);
	});
});

describe('labels by zoom', () => {
	it('fade over one octave, as the core graph does', () => {
		expect([0.25, 0.5, 1, 2].map((scale) => textAlpha(scale))).toEqual([0, 0, 1, 1]);
		expect(textAlpha(Math.SQRT1_2)).toBeCloseTo(0.5);
		expect(textAlpha(1, 1)).toBe(0);
		expect(textAlpha(1, -1)).toBe(1);
	});

	it('name the hovered node at any zoom', () => {
		expect(labelAlpha(0.25, 0, 1)).toBe(0);
		expect(labelAlpha(0.25, 0.6, 1)).toBe(0.6);
		expect(labelAlpha(2, 0, 0.2)).toBe(0.2);
	});
});

describe('Hover', () => {
	const go = (hover: Hover, node: string | null, now: number) =>
		hover.to(node, now, HOVER_TAU_MS);
	const weights = (hover: Hover, now: number) => Object.fromEntries(hover.weights(now));

	it('eases in and out alike', () => {
		const hover = new Hover();
		go(hover, 'a', 0);
		const rise = weights(hover, HOVER_TAU_MS).a!;
		expect(rise).toBeCloseTo(1 - 1 / Math.E);
		expect(weights(hover, 1000).a).toBe(1);
		go(hover, null, 1000);
		expect(weights(hover, 1000 + HOVER_TAU_MS).a).toBeCloseTo(1 - rise);
		expect(hover.done(1100)).toBe(false);
		expect(weights(hover, 2000)).toEqual({});
		expect(hover.idle).toBe(true);
	});

	it('cross-fades from one node to the next, and turns back, without a jump', () => {
		const hover = new Hover();
		go(hover, 'a', 0);
		const before = weights(hover, 100).a!;
		// Leave and enter arrive together as the pointer crosses over.
		go(hover, null, 100);
		go(hover, 'b', 100);
		expect(weights(hover, 100)).toEqual({ a: before, b: 0 });
		const mid = weights(hover, 180);
		go(hover, 'a', 180);
		expect(weights(hover, 180)).toEqual(mid);
		expect(weights(hover, 1500)).toEqual({ a: 1 });
	});

	it('takes no time with no duration', () => {
		const hover = new Hover();
		hover.to('a', 0, 0);
		expect([weights(hover, 0), hover.done(0)]).toEqual([{ a: 1 }, true]);
		hover.to(null, 0, 0);
		expect(weights(hover, 0)).toEqual({});
	});

	it('never brightens the rest while crossing over', () => {
		const hover = new Hover();
		go(hover, 'a', 0);
		go(hover, 'b', 600);
		for (let now = 600; now <= 1200; now += 20) {
			const rest = stance(
				hover.weights(now),
				() => false,
				() => false,
			);
			expect(rest.faded).toBe(1);
		}
		expect(
			stance(
				[
					['a', 0.6],
					['b', 0.3],
				],
				(node) => node === 'a',
				() => true,
			),
		).toMatchObject({ focus: 0.6, member: 0.8999999999999999, faded: 0 });
	});
});

describe('coreScale', () => {
	it('is device pixels to a world unit, so a link of 250 is as long as core’s', () => {
		expect(coreScale(0.5, 2)).toBe(1);
		expect(coreScale(2, 2)).toBe(4);
		expect(coreScale(0.25, 1)).toBe(0.25);
	});
});

describe('coreScale limits', () => {
	it('stays within a sane range, and is 1 for numbers that mean nothing', () => {
		expect([1e-6, 100, Infinity].map((px) => coreScale(px, 2))).toEqual([0.05, 8, 8]);
		expect([0, NaN, -5].map((px) => coreScale(px, 2))).toEqual([1, 1, 1]);
	});

	it('does not measure a pane with no room inside the padding', () => {
		const measure = () => 3;
		expect(paneScale(0, 500, 30, measure)).toBeNull();
		expect(paneScale(500, 1, 30, measure)).toBeNull();
		expect(paneScale(500, 60, 30, measure)).toBe(1);
		expect(paneScale(500, 61, 30, measure)).toBe(3);
	});
});

describe('Ticks', () => {
	const total = (rate: number, jitter = 0) => {
		const ticks = new Ticks();
		let steps = 0;
		for (let i = 0; i < rate * 2; i++) {
			steps += ticks.take((i * 1000) / rate + (i % 2 ? jitter : 0));
		}
		return steps;
	};

	it('ticks about 50 times a second at any frame rate', () => {
		for (const found of [total(30), total(60), total(120), total(60, -0.2)]) {
			expect(Math.abs(found - 100)).toBeLessThanOrEqual(2);
		}
	});

	it('does not catch up after a pause', () => {
		const ticks = new Ticks();
		ticks.take(0);
		expect(ticks.take(10_000)).toBe(4);
		// The backlog is gone, not merely put off.
		expect(ticks.take(10_020)).toBe(1);
		expect(ticks.take(10_040)).toBe(1);
	});
});

describe('followPointer', () => {
	it('listens until told to stop', () => {
		const target = new EventTarget();
		const seen: string[] = [];
		const stop = followPointer(
			target as Window,
			() => seen.push('move'),
			() => seen.push('up'),
		);
		target.dispatchEvent(new Event('mousemove'));
		target.dispatchEvent(new Event('mouseup'));
		stop();
		target.dispatchEvent(new Event('mousemove'));
		target.dispatchEvent(new Event('mouseup'));
		expect(seen).toEqual(['move', 'up']);
	});
});

describe('Approach after a long pause', () => {
	it('lands on the goal and is done', () => {
		const value = new Approach();
		value.to(1, 0, HOVER_TAU_MS);
		expect(value.value(10_000)).toBe(1);
		expect(value.done(10_000)).toBe(true);
	});
});

describe('Sizing', () => {
	it('gives first, none, resize across hidden, shown, hidden, shown', () => {
		const sizing = new Sizing();
		const sizes = [0, 800, 0, 800].map((width) => sizing.update(width, width));
		expect(sizes).toEqual(['none', 'first', 'none', 'resize']);
	});

	it('frames at the first real size only', () => {
		const sizing = new Sizing();
		expect(sizing.update(0, 0)).toBe('none');
		expect(sizing.update(1, 1)).toBe('none');
		expect(sizing.update(800, 600)).toBe('first');
		expect(sizing.update(800, 600)).toBe('none');
		expect(sizing.update(900, 600)).toBe('resize');
		// Hidden and shown again: redrawn, but left as it was framed.
		expect(sizing.update(0, 0)).toBe('none');
		expect(sizing.update(900, 600)).toBe('resize');
		sizing.reset();
		expect(sizing.update(900, 600)).toBe('first');
	});
});

describe('Hover.prune', () => {
	it('keeps what is lit until it has faded out', () => {
		const hover = new Hover();
		const lit = new Map([['old', 1]]);
		hover.to('old', 0, HOVER_TAU_MS);
		hover.to('new', 100, HOVER_TAU_MS);
		lit.set('new', 2);
		hover.prune(lit, 150);
		expect([...lit.keys()]).toEqual(['old', 'new']);
		hover.prune(lit, 2000);
		expect([...lit.keys()]).toEqual(['new']);
	});
});

describe('readable', () => {
	const white = 'rgb(255, 255, 255)';
	const dark = 'rgb(30, 30, 30)';

	it('measures contrast as WCAG does', () => {
		expect(contrast('rgb(0, 0, 0)', white)).toBeCloseTo(21);
		expect(contrast(white, white)).toBe(1);
		expect(contrast('nonsense', white)).toBeNull();
	});

	it('darkens on light and lightens on dark, only as far as needed', () => {
		for (const [colour, background] of [
			['rgb(224, 172, 0)', white],
			['rgb(0, 191, 188)', white],
			['rgb(40, 40, 90)', dark],
			['rgb(30, 30, 30)', dark],
			[white, white],
		] as const) {
			const found = contrast(readable(colour, background), background)!;
			expect(found).toBeGreaterThanOrEqual(3);
			expect(found).toBeLessThan(3.15);
		}
	});

	it('leaves alone what stands out already, or cannot be read', () => {
		expect(readable('rgb(224, 172, 0)', dark)).toBe('rgb(224, 172, 0)');
		expect(readable('nonsense', dark)).toBe('nonsense');
	});
});
