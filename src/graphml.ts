import type { MultiDirectedGraph } from 'graphology';
import { edgeRows, nodeRows, xmlAttribute, xmlText } from './export-common';

const KEYS = [
	['node', 'label', 'string'],
	['node', 'type', 'string'],
	['node', 'unresolved', 'boolean'],
	['node', 'props', 'string'],
	['edge', 'rel', 'string'],
	['edge', 'count', 'int'],
	['edge', 'subpaths', 'string'],
] as const;

const data = (values: [string, string | number | boolean | undefined][]) =>
	values
		.filter(([, value]) => value !== undefined)
		.map(([key, value]) => `<data key="${key}">${xmlText(String(value))}</data>`)
		.join('');

export function graphml(graph: MultiDirectedGraph): string {
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		// Marks the file as ours. Readers ignore comments.
		'<!-- generator: link-graph -->',
		'<graphml xmlns="http://graphml.graphdrawing.org/xmlns"' +
			' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' +
			' xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns' +
			' http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">',
		...KEYS.map(
			([on, name, type]) =>
				`  <key id="${name}" for="${on}" attr.name="${name}" attr.type="${type}"/>`,
		),
		'  <graph id="G" edgedefault="directed">',
		...nodeRows(graph).map(
			(n) =>
				`    <node id="${xmlAttribute(n.id)}">` +
				data([
					['label', n.label],
					['type', n.type],
					['unresolved', n.unresolved],
					['props', n.props],
				]) +
				'</node>',
		),
		...edgeRows(graph).map(
			(e) =>
				`    <edge id="${xmlAttribute(e.id)}" source="${xmlAttribute(e.source)}"` +
				` target="${xmlAttribute(e.target)}">` +
				data([
					['rel', e.rel],
					['count', e.count],
					['subpaths', e.subpaths],
				]) +
				'</edge>',
		),
		'  </graph>',
		'</graphml>',
		'',
	].join('\n');
}

export const isOwnGraphml = (text: string) =>
	/^<\?xml[^>]*\?>\s*<!-- generator: link-graph -->/.test(text);
