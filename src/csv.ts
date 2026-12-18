import type { MultiDirectedGraph } from 'graphology';
import { edgeRows, nodeRows } from './export-common';

export const NODE_HEADER = 'id,label,type,unresolved,props';
export const EDGE_HEADER = 'source,target,rel,count,subpaths';

/** RFC 4180 quoting. An absent value is empty; an empty string is `""`. */
export function csvField(value: string | number | boolean | undefined): string {
	if (value === undefined) return '';
	const text = String(value).replace(/\p{Surrogate}/gu, '\ufffd');
	return text === '' || /[",\r\n]|^ | $/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const table = (header: string, rows: (string | number | boolean | undefined)[][]) =>
	[header, ...rows.map((row) => row.map(csvField).join(','))].join('\n') + '\n';

export const nodesCsv = (graph: MultiDirectedGraph) =>
	table(
		NODE_HEADER,
		nodeRows(graph).map((n) => [n.id, n.label, n.type, n.unresolved, n.props]),
	);

export const edgesCsv = (graph: MultiDirectedGraph) =>
	table(
		EDGE_HEADER,
		edgeRows(graph).map((e) => [e.source, e.target, e.rel, e.count, e.subpaths]),
	);

/** Whether a file starts with exactly this header row. */
export const hasHeader = (text: string, header: string) =>
	text.split(/\r?\n/, 1)[0] === header;
