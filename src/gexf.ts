import type { MultiDirectedGraph } from 'graphology';
import { edgeRows, nodeRows, xmlAttribute } from './export-common';

const declare = (on: string, attributes: [string, string][]) => [
	`    <attributes class="${on}">`,
	...attributes.map(
		([name, type]) => `      <attribute id="${name}" title="${name}" type="${type}"/>`,
	),
	'    </attributes>',
];

const values = (list: [string, string | number | boolean | undefined][]) =>
	'<attvalues>' +
	list
		.filter(([, value]) => value !== undefined)
		.map(([key, value]) => `<attvalue for="${key}" value="${xmlAttribute(String(value))}"/>`)
		.join('') +
	'</attvalues>';

export function gexf(graph: MultiDirectedGraph): string {
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<gexf xmlns="http://gexf.net/1.3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' +
			' xsi:schemaLocation="http://gexf.net/1.3 http://gexf.net/1.3/gexf.xsd" version="1.3">',
		'  <meta><creator>link-graph</creator></meta>',
		'  <graph defaultedgetype="directed" mode="static">',
		...declare('node', [
			['type', 'string'],
			['unresolved', 'boolean'],
			['props', 'string'],
		]),
		...declare('edge', [
			['rel', 'string'],
			['count', 'integer'],
			['subpaths', 'string'],
		]),
		'    <nodes>',
		...nodeRows(graph).map(
			(n) =>
				`      <node id="${xmlAttribute(n.id)}" label="${xmlAttribute(n.label)}">` +
				values([
					['type', n.type],
					['unresolved', n.unresolved],
					['props', n.props],
				]) +
				'</node>',
		),
		'    </nodes>',
		'    <edges>',
		...edgeRows(graph).map(
			(e) =>
				`      <edge id="${xmlAttribute(e.id)}" source="${xmlAttribute(e.source)}"` +
				// Gephi merges parallel edges unless their kinds differ.
				` target="${xmlAttribute(e.target)}" kind="${xmlAttribute(e.rel)}"` +
				` weight="${e.count}">` +
				values([
					['rel', e.rel],
					['count', e.count],
					['subpaths', e.subpaths],
				]) +
				'</edge>',
		),
		'    </edges>',
		'  </graph>',
		'</gexf>',
		'',
	].join('\n');
}

export const isOwnGexf = (text: string) =>
	/^<\?xml[^>]*\?>\s*<gexf\b[^>]*>\s*<meta>\s*<creator>link-graph<\/creator>/.test(text);
