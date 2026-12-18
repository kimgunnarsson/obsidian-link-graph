import type { MultiDirectedGraph } from 'graphology';
import { sortKeys } from './serialise';

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export interface NodeRow {
	id: string;
	label: string;
	type?: string;
	unresolved: boolean;
	/** JSON object. */
	props?: string;
}

export interface EdgeRow {
	id: string;
	source: string;
	target: string;
	rel: string;
	count: number;
	/** JSON array. */
	subpaths?: string;
}

const json = (value: unknown) =>
	value === undefined ? undefined : JSON.stringify(sortKeys(value));

/** The graph as flat rows, in the same order as the JSON export. */
export function nodeRows(graph: MultiDirectedGraph): NodeRow[] {
	return graph
		.nodes()
		.sort(compare)
		.map((id) => {
			const a = graph.getNodeAttributes(id);
			return {
				id,
				label: a.label as string,
				type: a.type as string | undefined,
				unresolved: a.unresolved === true,
				props: json(a.props),
			};
		});
}

export function edgeRows(graph: MultiDirectedGraph): EdgeRow[] {
	return graph
		.edges()
		.sort(compare)
		.map((id) => {
			const a = graph.getEdgeAttributes(id);
			return {
				id,
				source: graph.source(id),
				target: graph.target(id),
				rel: a.rel as string,
				count: a.count as number,
				subpaths: json(a.subpaths),
			};
		});
}

/** Characters XML 1.0 cannot hold: most C0 controls, lone surrogates, U+FFFE and U+FFFF. */
const sanitise = (text: string) =>
	text
		// eslint-disable-next-line no-control-regex -- removing them is the point
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
		.replace(/\p{Surrogate}/gu, '\ufffd');

const ENTITIES: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	'\t': '&#9;',
	'\n': '&#10;',
	'\r': '&#13;',
};

/** For element content. A raw carriage return would be read back as a line feed. */
export const xmlText = (value: string) =>
	sanitise(value).replace(/[&<>"\r]/g, (c) => ENTITIES[c]!);

/** For attribute values, where raw white space would be read back as spaces. */
export const xmlAttribute = (value: string) =>
	sanitise(value).replace(/[&<>"\t\n\r]/g, (c) => ENTITIES[c]!);
