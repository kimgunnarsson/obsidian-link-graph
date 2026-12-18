import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOCUS, SLOTS } from '../src/highlight';
import { createRenderer, NoWebGL2, STANCE } from '../src/sigma-adapter';

describe('createRenderer without WebGL2', () => {
	const make = () => createRenderer({} as never, {} as never, {} as never);

	it('says what is missing, before sigma is evaluated', () => {
		// Node has no WebGL2RenderingContext, and requiring sigma here would throw on that.
		expect(make).toThrow(NoWebGL2);
		expect(make).toThrow("This graph view needs WebGL2, which this device doesn't support.");
	});

	it('says the same when there is the type but no context', async () => {
		vi.resetModules();
		vi.stubGlobal('WebGL2RenderingContext', class {});
		vi.stubGlobal('createEl', () => ({ getContext: () => null }));
		const fresh = await import('../src/sigma-adapter');
		expect(() => fresh.createRenderer({} as never, {} as never, {} as never)).toThrow(
			fresh.NoWebGL2,
		);
		vi.unstubAllGlobals();
	});
});

describe('supportsWebGL2', () => {
	beforeEach(() => {
		vi.resetModules();
		vi.stubGlobal('WebGL2RenderingContext', class {});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('asks once, and gives the context back at once', async () => {
		const loseContext = vi.fn();
		const getContext = vi.fn(() => ({ getExtension: () => ({ loseContext }) }));
		vi.stubGlobal('createEl', () => ({ getContext }));
		const { supportsWebGL2 } = await import('../src/sigma-adapter');
		expect([supportsWebGL2(), supportsWebGL2(), supportsWebGL2()]).toEqual([true, true, true]);
		expect([getContext.mock.calls.length, loseContext.mock.calls.length]).toEqual([1, 1]);
	});
});

// The shader itself cannot run here; this holds its bit layout to that of Slots.
describe('the shaders’ lit bits', () => {
	it('reads one bit for each slot, the focus ones from where Slots puts them', () => {
		const shifts = [...STANCE.matchAll(/float\(set (?:>> (\d+) )?& 1\)/g)].map(([, by]) =>
			Number(by ?? 0),
		);
		expect(shifts).toEqual(Array.from({ length: SLOTS }, (_, i) => i));
		expect(STANCE).toContain('dot(low, u_weights0) + dot(high, u_weights1)');
		expect([SLOTS, FOCUS]).toEqual([8, SLOTS]);
	});
});
