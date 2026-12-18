/**
 * The N-Triples and JSON-LD files must say the same triples. Ours are read by a small
 * strict parser, and the JSON-LD by jsonld.js in safe mode, which refuses to drop anything.
 */
import type { MultiDirectedGraph } from 'graphology';
import jsonldjs from 'jsonld';
import { describe, expect, it } from 'vitest';
import { IriValidationStrategy, validateIri } from 'validate-iri';
import { jsonld } from '../src/jsonld';
import { parseMappings } from '../src/mappings';
import { ntriples } from '../src/ntriples';
import { DEFAULT_SETTINGS, Settings } from '../src/options';
import { fixtureGraph, tokenNotes } from './fixtures/graph';
import { mappedSettings, oddNamesGraph, tortureGraph } from './fixtures/linked';

const IRI = String.raw`<([^\x00-\x20<>"{}|^\x60\\]*)>`;
const STRING = String.raw`"((?:[^"\\\n\r]|\\[tbnrf"'\\]|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8})*)"`;
// One triple, no graph name, blank node or language tag: we write none of them.
const LINE = new RegExp(`^${IRI} ${IRI} (?:${IRI}|${STRING}(?:\\^\\^${IRI})?) \\.$`);
const ESCAPED: Record<string, string> = { t: '\t', b: '\b', n: '\n', r: '\r', f: '\f' };

const unescaped = (text: string) =>
	text.replace(/\\(?:u(.{4})|U(.{8})|(.))/g, (_, short, long, one: string) =>
		one ? (ESCAPED[one] ?? one) : String.fromCodePoint(parseInt(short ?? long, 16)),
	);

/** The triples in a comparable form, sorted, every IRI checked against RFC 3987. */
function triples(text: string): string[] {
	const iri = (value: string) => {
		expect(validateIri(value, IriValidationStrategy.Strict), value).toBeUndefined();
		return value;
	};
	return text
		.split('\n')
		.filter((line) => line && !line.startsWith('#'))
		.map((line) => {
			const found = LINE.exec(line);
			if (!found) throw new Error(`Not an N-Triples line: ${line}`);
			const [, s, p, o, value, datatype] = found;
			const object =
				o !== undefined
					? [iri(o)]
					: [unescaped(value!), iri(datatype ?? 'http://www.w3.org/2001/XMLSchema#string')];
			return JSON.stringify([iri(s!), iri(p!), ...object]);
		})
		.sort();
}

const graphs: [string, () => MultiDirectedGraph][] = [
	['the fixture graph', () => fixtureGraph()],
	['the token graph', () => fixtureGraph(tokenNotes)],
	['the torture graph', tortureGraph],
	['odd names', oddNamesGraph],
];
const variants: [string, Partial<Settings>][] = [
	['unmapped', {}],
	['mapped', mappedSettings],
	['mapped, pretty', { ...mappedSettings, pretty: true }],
	['another base', { baseIri: 'http://xn--bcher-kva.example/a/b/' }],
];

describe.each(graphs)('%s', (_, make) => {
	it.each(variants)('says the same in both files, %s', async (_name, changed) => {
		const settings = { ...DEFAULT_SETTINGS, ...changed };
		const options = {
			base: settings.baseIri,
			mappings: parseMappings(settings.ldMappings, settings.baseIri),
		};
		expect(options.mappings.errors).toEqual([]);
		const graph = make();
		const ours = triples(ntriples(graph, options));
		const theirs = (await jsonldjs.toRDF(JSON.parse(jsonld(graph, options, settings.pretty)), {
			format: 'application/n-quads',
			safe: true,
		} as Parameters<typeof jsonldjs.toRDF>[1])) as unknown as string;
		expect(triples(theirs)).toEqual(ours);
		expect(new Set(ours).size).toBe(ours.length);
	});
});
