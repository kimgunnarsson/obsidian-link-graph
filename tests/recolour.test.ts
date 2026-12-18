import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoreWatch } from '../src/groups';
import { createGraphViewClass } from '../src/view';

vi.mock('obsidian', () => ({
	BasesView: class {},
	ItemView: class {},
	getAllTags: (cache: { tags: string[] }) => cache.tags,
}));

/** The view's own wiring from a graph event to colours, with the drawing left out. */
describe('recolouring on a graph version event', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal('window', globalThis);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('takes up a tag edit, and never reads a note outside the graph', async () => {
		const tags: Record<string, string[]> = { 'A.md': [], 'Secret.md': ['#salary'] };
		const read: string[] = [];
		const host = {
			// Secret.md is excluded: listed by the base, but not in the graph.
			graphs: { forView: () => ({ hasNode: (key: string) => key === 'A.md' }) },
			waitMs: () => 0,
			buildPending: () => false,
		};
		const View = createGraphViewClass(host as never);
		const core = new CoreWatch(
			{
				stat: async () => ({ mtime: 1 }),
				read: async () =>
					'{"colorGroups":[{"query":"tag:salary","color":{"rgb":255}}]}',
				every: () => () => {},
			},
			() => {},
		);
		const view = Object.assign(Object.create(View.prototype) as object, {
			destroyed: false,
			timer: null,
			coloured: '',
			core,
			data: { data: [], groupedData: [] },
			config: { get: () => true },
			graph: {
				mapNodes: <T>(each: (key: string, a: { kind: string }) => T) =>
					Object.keys(tags).map((key) => each(key, { kind: 'entry' })),
			},
			hovering: { current: null },
			app: {
				workspace: { onLayoutReady: (run: () => void) => run() },
				vault: {
					getFileByPath: (path: string) => ({ path, name: path }),
				},
				metadataCache: {
					getFileCache: ({ path }: { path: string }) => {
						read.push(path);
						return { tags: tags[path] };
					},
				},
			},
			// An edit that leaves the picture alone: draw() has nothing to do.
			draw: () => {},
			showLegend: () => {},
		}) as unknown as {
			colours: { tints: Map<string, unknown> };
			graphChanged(event: 'stale' | 'fresh'): void;
		};

		view.graphChanged('stale');
		await vi.runAllTimersAsync();
		view.graphChanged('fresh');
		await vi.runAllTimersAsync();
		expect([...view.colours.tints.keys()]).toEqual([]);

		tags['A.md'] = ['#salary'];
		view.graphChanged('fresh');
		await vi.runAllTimersAsync();
		expect([...view.colours.tints.keys()]).toEqual(['A.md']);
		expect(read).not.toContain('Secret.md');
	});
});
