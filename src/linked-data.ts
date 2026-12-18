import type { MultiDirectedGraph } from 'graphology';
import { compare, nodeIri, segment, wellFormed, XSD } from './iri';
import { Mappings } from './mappings';

export interface LinkedDataOptions {
	base: string;
	mappings: Mappings;
}

/** A value with its datatype; a plain string has none. */
export interface Literal {
	value: string;
	datatype?: string;
}

/**
 * `1.5` as `1.5E0`. JSON-LD processors rewrite every double to this form, to 16
 * significant digits, so writing it keeps their triples the same as the N-Triples ones.
 */
const canonicalDouble = (value: number) => value.toExponential(15).replace(/(\d)0*e\+?/, '$1E');

function literalsOf(value: unknown): Literal[] {
	if (typeof value === 'string') return [{ value: wellFormed(value) }];
	if (typeof value === 'boolean') return [{ value: String(value), datatype: `${XSD}boolean` }];
	if (typeof value === 'number' && Number.isFinite(value)) {
		return [
			Number.isSafeInteger(value)
				? { value: String(value), datatype: `${XSD}integer` }
				: { value: canonicalDouble(value), datatype: `${XSD}double` },
		];
	}
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		return [{ value: value.toISOString() }];
	}
	// Nested objects, and nothing at all.
	return [];
}

const term = (mapped: string | undefined, base: string, kind: string, name: string) =>
	mapped ?? `${base}${kind}#${segment(name)}`;

export interface Resource {
	iri: string;
	label: string;
	/** IRI. */
	type?: string;
	/** Copied properties: predicate name, already encoded, and its distinct values. */
	props: [string, Literal[]][];
	/** Targets by predicate IRI. */
	links: Map<string, Set<string>>;
}

/**
 * The graph as both linked-data writers see it, so that they cannot disagree. Counts,
 * headings and blocks are left out, and links that say the same thing are one.
 */
export function describeGraph(graph: MultiDirectedGraph, { base, mappings }: LinkedDataOptions) {
	const resources = new Map<string, Resource>();

	for (const key of graph.nodes().sort(compare)) {
		const a = graph.getNodeAttributes(key);
		const props = new Map<string, Map<string, Literal>>();
		for (const [name, value] of Object.entries((a.props ?? {}) as Record<string, unknown>)) {
			const values = (Array.isArray(value) ? value : [value]).flatMap(literalsOf);
			if (values.length === 0) continue;
			const encoded = segment(name);
			const into = props.get(encoded) ?? new Map<string, Literal>();
			for (const v of values) into.set(JSON.stringify([v.value, v.datatype ?? '']), v);
			props.set(encoded, into);
		}
		const type = a.type as string | undefined;
		resources.set(key, {
			iri: nodeIri(graph, base, key),
			label: wellFormed(a.label as string),
			...(type !== undefined && {
				type: term(mappings.type.get(type.normalize('NFC')), base, 'type', type),
			}),
			props: [...props]
				.sort(([x], [y]) => compare(x, y))
				.map(([name, values]) => [
					name,
					[...values].sort(([x], [y]) => compare(x, y)).map(([, v]) => v),
				]),
			links: new Map(),
		});
	}

	graph.forEachEdge((_, attributes, source, target) => {
		const rel = attributes.rel as string;
		const iri = term(mappings.rel.get(rel.normalize('NFC')), base, 'rel', rel);
		const links = resources.get(source)!.links;
		const targets = links.get(iri) ?? new Set<string>();
		links.set(iri, targets.add(resources.get(target)!.iri));
	});

	return [...resources.values()];
}

/** Some tools end a line at these, and both formats can write them as escapes. */
export const escapeSeparators = (text: string) =>
	text.replace(
		/[\u0085\u2028\u2029]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`,
	);
