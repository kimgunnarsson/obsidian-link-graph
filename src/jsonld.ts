import type { MultiDirectedGraph } from 'graphology';
import { compare, MARKER, RDFS, XSD } from './iri';
import { describeGraph, escapeSeparators, LinkedDataOptions } from './linked-data';

const sorted = (object: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(object).sort(([a], [b]) => compare(a, b)));

/**
 * JSON-LD 1.1 without `@vocab`: every key is a compact or full IRI. The first node of
 * `@graph` marks the file as ours, as JSON has no comments. Compact output has one node
 * per line.
 */
export function jsonld(
	graph: MultiDirectedGraph,
	options: LinkedDataOptions,
	pretty = false,
): string {
	const { base, mappings } = options;
	const resources = describeGraph(graph, options);
	const relative = (iri: string) => (iri.startsWith(base) ? iri.slice(base.length) : iri);
	// Longest namespace first, then by name.
	const prefixes = [...mappings.prefixes].sort(
		([a, x], [b, y]) => y.length - x.length || compare(a, b),
	);
	/** How an IRI is written as a predicate or type: by our prefixes, a declared one, or in full. */
	const compact = (iri: string) => {
		for (const kind of ['rel', 'type']) {
			const ours = `${base}${kind}#`;
			if (iri.startsWith(ours)) return `${kind}:${iri.slice(ours.length)}`;
		}
		for (const [name, namespace] of prefixes) {
			const local = iri.slice(namespace.length);
			if (iri.startsWith(namespace) && local && !local.startsWith('//')) {
				return `${name}:${local}`;
			}
		}
		return iri;
	};
	const namespace = (kind: string) => ({ '@id': `${base}${kind}#`, '@prefix': true });

	const context: Record<string, unknown> = {
		'@base': base,
		label: `${RDFS}label`,
		rel: namespace('rel'),
		prop: namespace('prop'),
		type: namespace('type'),
		xsd: XSD,
	};
	for (const [name, iri] of [...mappings.prefixes].sort(([a], [b]) => compare(a, b))) {
		// A plain string only works as a prefix if the IRI ends in a delimiter.
		context[name] = /[:/?#[\]@]$/.test(iri) ? iri : { '@id': iri, '@prefix': true };
	}
	const predicates = new Set(resources.flatMap((r) => [...r.links.keys()].map(compact)));
	for (const key of [...predicates].sort(compare)) context[key] = { '@type': '@id' };

	const nodes = resources
		.map(({ iri, label, type, props, links }) => {
			const node: Record<string, unknown> = { '@id': relative(iri), label };
			if (type) node['@type'] = compact(type);
			for (const [name, values] of props) {
				node[`prop:${name}`] = values.map(({ value, datatype }) =>
					datatype ? { '@value': value, '@type': datatype } : { '@value': value },
				);
			}
			for (const [predicate, targets] of links) {
				node[compact(predicate)] = [...targets].map(relative).sort(compare);
			}
			return sorted(node);
		})
		.sort((a, b) => compare(a['@id'] as string, b['@id'] as string));
	const all = [{ '@id': '', [`${RDFS}comment`]: MARKER }, ...nodes];

	const text = pretty
		? JSON.stringify({ '@context': context, '@graph': all }, null, '\t')
		: [
				`{"@context":${JSON.stringify(context)},`,
				'"@graph":[',
				all.map((node) => JSON.stringify(node)).join(',\n'),
				']}',
			].join('\n');
	return `${escapeSeparators(text)}\n`;
}

export const isOwnJsonld = (text: string) =>
	/"@graph":\s*\[\s*\{\s*"@id":\s*"",\s*"http:\/\/www\.w3\.org\/2000\/01\/rdf-schema#comment":\s*"generator: link-graph"/.test(
		text,
	);
