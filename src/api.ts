import type { MultiDirectedGraph } from 'graphology';
import { missingKey } from './build';

/** Triggered on `app.workspace` when the API arrives or goes away. */
export const API_EVENT = 'link-graph:api';

export interface ApiNote {
	/** The vault path, or `unresolved:<name>` for a note that does not exist yet. */
	key: string;
	label: string;
	type: string | null;
	unresolved: boolean;
	attachment: boolean;
}

export interface ApiLink {
	source: string;
	target: string;
	/** The property the link sits in, `body` or `embed`. */
	rel: string;
	count: number;
}

/**
 * What other plugins may read, as `app.plugins.plugins['link-graph'].api`. Everything
 * is a copy, so the graph cannot be changed from outside. Excluded notes are not in the
 * graph, and so are unknown here too.
 */
export interface LinkGraphApi {
	/** Raised only when something here changes in a way that breaks callers. */
	readonly version: 1;
	/** False until the first build after start-up. */
	ready(): boolean;
	note(key: string): ApiNote | null;
	/** The links to and from a note, each once. */
	links(key: string): ApiLink[];
	/** The key of the note a link leads to, or null if it is not in the graph. */
	target(linktext: string, from: string): string | null;
	/** Calls back after each new build. Returns a function that stops it. */
	onChange(callback: () => void): () => void;
}

export interface ApiHost {
	/** The current graph, or null before the first build. */
	graph(): MultiDirectedGraph | null;
	/** The path of the file a link opens, `null` if there is none. */
	resolve(linkpath: string, from: string): string | null;
	parseLink(linktext: string): { path: string };
	subscribe(callback: () => void): () => void;
}

export function createApi(host: ApiHost): LinkGraphApi {
	return {
		version: 1,
		ready: () => host.graph() !== null,
		note(key) {
			const graph = host.graph();
			if (!graph?.hasNode(key)) return null;
			const { label, type, unresolved, attachment } = graph.getNodeAttributes(key);
			return {
				key,
				label: label as string,
				type: (type as string | undefined) ?? null,
				unresolved: unresolved === true,
				attachment: attachment === true,
			};
		},
		links(key) {
			const graph = host.graph();
			if (!graph?.hasNode(key)) return [];
			return graph.mapEdges(key, (_edge, attributes, source, target) => ({
				source,
				target,
				rel: attributes.rel as string,
				count: attributes.count as number,
			}));
		},
		target(linktext, from) {
			const { path } = host.parseLink(linktext);
			const key = path ? (host.resolve(path, from) ?? missingKey(path)) : from;
			return host.graph()?.hasNode(key) ? key : null;
		},
		onChange: (callback) => host.subscribe(callback),
	};
}
