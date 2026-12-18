import type { MultiDirectedGraph } from 'graphology';

/** `stale`: something changed. `fresh`: a new build is ready. `failed`: it is not. */
export type GraphEvent = 'stale' | 'fresh' | 'failed';

/** The last build, kept for queries and views until something changes. */
export class GraphCache {
	private graph: MultiDirectedGraph | null = null;
	private stale = true;
	private builds = 0;
	private built = '';
	private listeners = new Set<(event: GraphEvent) => void>();

	constructor(private build: () => MultiDirectedGraph) {}

	/** Changes with every build. */
	get version(): number {
		return this.builds;
	}

	/** ISO 8601 time of the last build, or '' before the first. */
	get builtAt(): string {
		return this.built;
	}

	/** Builds on demand, without telling listeners: they already heard it was stale. */
	get(): MultiDirectedGraph {
		return !this.stale && this.graph ? this.graph : this.rebuild();
	}

	/**
	 * The graph a view should draw. While a build is pending that is the last one, or
	 * null before the first, so that each change is built only once.
	 */
	forView(buildPending: boolean): MultiDirectedGraph | null {
		return buildPending ? this.graph : this.get();
	}

	refresh(): MultiDirectedGraph {
		let graph: MultiDirectedGraph;
		try {
			graph = this.rebuild();
		} catch (error) {
			// Views waiting for this build would otherwise wait for good.
			this.emit('failed');
			throw error;
		}
		this.emit('fresh');
		return graph;
	}

	invalidate(): void {
		this.stale = true;
		this.emit('stale');
	}

	/** Returns a function that removes the listener. */
	subscribe(listener: (event: GraphEvent) => void): () => void {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	}

	private rebuild(): MultiDirectedGraph {
		this.graph = this.build();
		this.stale = false;
		this.builds++;
		this.built = new Date().toISOString();
		return this.graph;
	}

	private emit(event: GraphEvent): void {
		for (const listener of this.listeners) listener(event);
	}
}
