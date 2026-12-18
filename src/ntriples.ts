import type { MultiDirectedGraph } from 'graphology';
import { compare, MARKER, RDF_TYPE, RDFS } from './iri';
import { describeGraph, escapeSeparators, LinkedDataOptions, Literal } from './linked-data';

const HEADER = `# ${MARKER}`;

const ESCAPES: Record<string, string> = {
	'"': '\\"',
	'\\': '\\\\',
	'\n': '\\n',
	'\r': '\\r',
	'\t': '\\t',
	'\b': '\\b',
	'\f': '\\f',
};

const quoted = (text: string) =>
	`"${escapeSeparators(
		text.replace(
			// eslint-disable-next-line no-control-regex -- escaping them is the point
			/["\\\u0000-\u001f\u007f]/g,
			(c) => ESCAPES[c] ?? `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`,
		),
	)}"`;

const ref = (iri: string) => {
	// The encoding leaves none of these, so one here is a bug not to be written out.
	// eslint-disable-next-line no-control-regex -- the grammar excludes them
	if (/[\u0000-\u0020<>"{}|^`\\]/.test(iri)) throw new Error(`Not an IRI: ${iri}`);
	return `<${iri}>`;
};

const literal = ({ value, datatype }: Literal) =>
	quoted(value) + (datatype ? `^^${ref(datatype)}` : '');

/** One triple per line, sorted and without repeats. */
export function ntriples(graph: MultiDirectedGraph, options: LinkedDataOptions): string {
	const resources = describeGraph(graph, options);
	const lines = new Set<string>();
	const add = (subject: string, predicate: string, object: string) =>
		lines.add(`${ref(subject)} ${ref(predicate)} ${object} .`);

	add(options.base, `${RDFS}comment`, quoted(MARKER));
	for (const { iri, label, type, props, links } of resources) {
		add(iri, `${RDFS}label`, quoted(label));
		if (type) add(iri, RDF_TYPE, ref(type));
		for (const [name, values] of props) {
			for (const value of values) add(iri, `${options.base}prop#${name}`, literal(value));
		}
		for (const [predicate, targets] of links) {
			for (const target of targets) add(iri, predicate, ref(target));
		}
	}
	return [HEADER, ...[...lines].sort(compare), ''].join('\n');
}

export const isOwnNtriples = (text: string) => text.startsWith(`${HEADER}\n`);
