import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/options';
import { Scheduler } from '../src/scheduler';
import { SettingsStore } from '../src/settings-store';

function setup() {
	const store = new SettingsStore({ ...DEFAULT_SETTINGS, exclude: ['Private'] });
	const state = { writesHere: true, error: null as Error | null, invalidated: 0, refreshed: 0 };
	const builds: string[][] = [];
	const notices: string[] = [];
	const scheduler = new Scheduler({
		waitMs: () => store.committed.waitMs,
		outputPaths: () => ['out/g.json'],
		writesHere: () => state.writesHere,
		rebuild: async () => {
			if (state.error) throw state.error;
			builds.push(store.committed.exclude);
			return 'written';
		},
		invalidate: () => state.invalidated++,
		refreshViews: () => state.refreshed++,
		notify: (message) => notices.push(message),
		logError: () => {},
		setTimer: (callback, ms) => setTimeout(callback, ms) as unknown as number,
		clearTimer: (id) => clearTimeout(id),
	});
	return { store, state, builds, notices, scheduler };
}

const wait = (ms = 2000) => vi.advanceTimersByTimeAsync(ms);

describe('Scheduler', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it('does nothing before start, or if stopped first', async () => {
		const { scheduler, builds } = setup();
		scheduler.changed('a.md');
		await wait();
		scheduler.stop();
		scheduler.start();
		await wait();
		expect(builds).toEqual([]);
	});

	it('coalesces a burst of changes into one build', async () => {
		const { scheduler, builds } = setup();
		scheduler.start();
		for (let i = 0; i < 5; i++) {
			await wait(1000);
			scheduler.changed('a.md');
		}
		expect(builds).toHaveLength(0);
		await wait();
		expect(builds).toHaveLength(1);
		scheduler.resolved();
		await wait();
		expect(builds).toHaveLength(1);
	});

	it('cancels a pending build on stop', async () => {
		const { scheduler, builds } = setup();
		scheduler.start();
		scheduler.stop();
		await wait();
		expect(builds).toEqual([]);
	});

	it('ignores its own file and folders', async () => {
		const { scheduler, builds } = setup();
		scheduler.start();
		await wait();
		scheduler.created('out');
		scheduler.created('out/g.json');
		scheduler.changed('out/g.json');
		await wait();
		expect(builds).toHaveLength(1);
		scheduler.created('other');
		await wait();
		expect(builds).toHaveLength(2);
	});

	it('invalidates the held graph on changes, even when writing is off', () => {
		const { scheduler, state } = setup();
		state.writesHere = false;
		scheduler.start();
		scheduler.changed('a.md');
		scheduler.resolved();
		scheduler.changed('out/g.json');
		expect(state.invalidated).toBe(3);
	});

	it('brings views up to date when writing is off, and says when a build is pending', async () => {
		const { scheduler, state } = setup();
		state.writesHere = false;
		scheduler.start();
		expect(scheduler.pending).toBe(true);
		await wait();
		expect([scheduler.pending, state.refreshed]).toEqual([false, 1]);
	});

	it('does not build when writing is off, and says so if asked', async () => {
		const { scheduler, state, builds, notices } = setup();
		state.writesHere = false;
		scheduler.start();
		await wait();
		expect(notices).toEqual([]);
		await scheduler.runManually();
		expect(builds).toEqual([]);
		expect(notices).toEqual(['Writing is turned off on this device']);
	});

	it('never builds with uncommitted settings', async () => {
		const { scheduler, store, builds } = setup();
		scheduler.start();
		store.edit('exclude', ['Privat']);
		await wait();
		scheduler.changed('a.md');
		await wait();
		await scheduler.runManually();
		expect(builds).toEqual([['Private'], ['Private'], ['Private']]);
		store.replace({ ...store.committed, pretty: true });
		expect(store.committed.exclude).toEqual(['Private']);
		expect(store.commit()).toBe(true);
		expect(store.committed).toMatchObject({ exclude: ['Privat'], pretty: true });
		expect(store.commit()).toBe(false);
	});

	it('reports each automatic error once, and manual results every time', async () => {
		const { scheduler, state, notices } = setup();
		state.error = new Error('no room');
		scheduler.start();
		await wait();
		scheduler.resolved();
		await wait();
		expect(notices).toEqual(['Link Graph export failed: no room']);
		await scheduler.runManually();
		state.error = null;
		await scheduler.runManually();
		expect(notices.slice(1)).toEqual([
			'Link Graph export failed: no room',
			'Link Graph export written',
		]);
		state.error = new Error('no room');
		scheduler.changed('a.md');
		await wait();
		expect(notices).toHaveLength(4);
	});
});

describe('SettingsStore', () => {
	it('drops a discarded edit and keeps the others', () => {
		const store = new SettingsStore(DEFAULT_SETTINGS);
		store.edit('outputPath', 'graph-expor.json');
		store.edit('pretty', true);
		store.discard('outputPath');
		expect(store.draft.outputPath).toBe(DEFAULT_SETTINGS.outputPath);
		store.commit();
		expect(store.committed).toEqual({ ...DEFAULT_SETTINGS, pretty: true });
	});
});
