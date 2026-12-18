import { MultiDirectedGraph } from 'graphology';
import { describe, expect, it } from 'vitest';
import { build, NoteCache } from '../src/build';
import { baseIriError, DEFAULT_BASE_IRI, segment, validBaseIri } from '../src/iri';
import { isOwnJsonld, jsonld } from '../src/jsonld';
import { parseMappings } from '../src/mappings';
import { isOwnNtriples, ntriples } from '../src/ntriples';
import { coerceSettings, DEFAULT_SETTINGS, Settings } from '../src/options';
import { fakeSource, link, prop } from './fake';

const B = DEFAULT_BASE_IRI;
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';

const notes: Record<string, NoteCache> = {
	'People/Ada Lovelace.md': {
		frontmatter: {
			kind: 'person',
			born: 1815,
			ratio: 1.5,
			big: 1e21,
			active: false,
			since: '2026-12-18',
			tags: ['poet', 'maths', 'poet', ['nested'], null],
			meta: { x: 1 },
			none: null,
			nan: NaN,
			secret: '[[Private/Secret]]',
		},
		frontmatterLinks: [
			prop('has part', 'People/Ada Lovelace'),
			prop('secret', 'Private/Secret'),
		],
		links: [link('Analytical Engine'), link('Private/Secret')],
	},
	'Projects/Café #1.md': {
		frontmatterLinks: [prop('owner', 'People/Ada Lovelace'), prop('related', 'People/Ada Lovelace')],
		links: [link('People/Ada Lovelace'), link('People/Ada Lovelace')],
	},
	'Private/Secret.md': { frontmatter: { kind: 'person' } },
};
const make = (changed: Partial<Settings> = {}) =>
	build(fakeSource(notes), {
		...DEFAULT_SETTINGS,
		typeProperty: 'kind',
		copyProps: 'all',
		keepSubpath: true,
		exclude: ['Private'],
		...changed,
	});
const options = (lines: string[] = [], base = B) => ({
	base,
	mappings: parseMappings(lines, base),
});
const mapped = options([
	'rel:related = skos:related',
	'rel:body = skos:related',
	'type:person = schema:Person',
	'prefix skos = http://www.w3.org/2004/02/skos/core#',
	'prefix schema = https://schema.org/',
]);

describe('IRI segments', () => {
	it.each([
		['Cafe\u0301 #1 ?.md', 'Café%20%231%20%3F.md'],
		['日本語 ノート.md', '日本語%20ノート.md'],
		['emoji 🚀.md', 'emoji%20%F0%9F%9A%80.md'],
		['100% [draft] (v2).md', '100%25%20%5Bdraft%5D%20%28v2%29.md'],
		['back\\slash.md', 'back%5Cslash.md'],
		['a\u00a0b\u202ec\ufdd0', 'a%C2%A0b%E2%80%AEc%EF%B7%90'],
		['x:y/z@"<>{}|^`', 'x%3Ay%2Fz%40%22%3C%3E%7B%7D%7C%5E%60'],
		['&+=;,$!*\'', '%26%2B%3D%3B%2C%24%21%2A%27'],
		['Ägare-1_~', 'Ägare-1_~'],
		['\ud800', '%EF%BF%BD'],
		['..', '%2E%2E'],
	])('encodes %j', (name, encoded) => {
		expect(segment(name)).toBe(encoded);
	});

	it('accepts only a usable base', () => {
		for (const good of [B, 'http://example.org:8080/v/', 'https://ex.org/a%20b/é/']) {
			expect(validBaseIri(good), good).toBe(true);
		}
		const bad = [
			...['https://ex.org', 'ftp://ex.org/', 'urn:x:', 'https:///', 'https://ex.org/a b/'],
			...['https://ex.org/?q=/', 'https://ex.org/#/', 'https://ex.org/a/../', 'https://a:b/'],
			...['https://ex.org/<>/', 'https://ex.org/\u00a0/', 'vault/', ''],
		];
		for (const base of bad) expect(validBaseIri(base), base).toBe(false);
	});

	it.each([
		['https://x#y/', 'query or a fragment'],
		['https://a?b/', 'query or a fragment'],
		['https://a/?', 'query or a fragment'],
		['https://u:p@h/', 'user name or password'],
		['https://@h/', 'user name or password'],
		['https://ex.org/v', 'must end with /'],
		['https:///x/', 'and a host'],
		['ftp://ex.org/', 'must start with http'],
		['https://[::1]/', 'cannot hold'],
	])('says why %s is refused', (base, reason) => {
		expect(baseIriError(base)).toContain(reason);
		expect(coerceSettings({ baseIri: 'nope' }, (p) => p).baseIri).toBe(B);
		expect(coerceSettings({ baseIri: 'https://x.org/' }, (p) => p).baseIri).toBe('https://x.org/');
	});
});

describe('mappings', () => {
	const parse = (lines: string[]) => parseMappings(lines, B);
	const reason = (line: string, ...before: string[]) => {
		const { errors, rel, type } = parse([...before, line]);
		expect([rel.size, type.size, errors.length]).toEqual([0, 0, 1]);
		return errors[0]!.slice(line.length + 2);
	};

	it('gives every term in full, wherever its prefix is declared', () => {
		const { rel, type, errors } = parse([
			'rel: has part = schema:hasPart',
			'type:person=<https://schema.org/Person>',
			'rel:x:y = urn:example:xy',
			'prefix schema = <https://schema.org/>',
		]);
		expect(errors).toEqual([]);
		expect(rel.get('has part')).toBe('https://schema.org/hasPart');
		expect(type.get('person')).toBe('https://schema.org/Person');
		expect(rel.get('x:y')).toBe('urn:example:xy');
	});

	it.each([
		['nonsense', 'expected rel:name'],
		['rel:a = skos:related', 'unknown prefix "skos"'],
		['rel:b = not-an-iri', 'expected an IRI or prefix:name'],
		['rel:c = https://ex.org/x"y', 'character an IRI cannot hold'],
		['rel:c = https://ex.org/x\u0085', 'character an IRI cannot hold'],
		['rel:c = https://ex.org/a#b#c', 'character an IRI cannot hold'],
		['rel:c = https://ex.org/a/../b', '. or ..'],
		['rel:c = rel://x', '"rel:" is reserved'],
		['rel:c = urn:x:', 'cannot end with :'],
		[`rel:c = ${RDFS}label`, 'cannot be mapped to'],
		[`type:c = ${RDFS}comment`, 'cannot be mapped to'],
		['rel:c = http://www.w3.org/1999/02/22-rdf-syntax-ns#type', 'cannot be mapped to'],
		[`rel:c = ${B}rel#x`, 'own rel#'],
		[`type:c = ${B}type#x`, 'own rel#'],
		[`rel:c = ${B}prop#born`, 'own rel#'],
		[`rel:c = ${B}unresolved#x`, 'own rel#'],
		['prefix rel = https://x.org/', 'reserved'],
		['prefix http = https://x.org/', 'reserved'],
		['prefix 1x = https://x.org/', 'not a prefix name'],
		['prefix p = relative/path', 'not an absolute IRI'],
	])('leaves out %j and says why', (line, why) => {
		expect(reason(line)).toContain(why);
	});

	it('refuses an IRI whose scheme is a declared prefix, in either order', () => {
		const declare = 'prefix ex = https://ex.org/';
		expect(reason('rel:n = ex://evil', declare)).toContain('ambiguous');
		const { prefixes, errors } = parse(['prefix q = ex://ns/', declare]);
		expect([...prefixes.keys()]).toEqual(['ex']);
		expect(errors).toEqual([expect.stringContaining('ambiguous')]);
		expect(parse(['rel:n = ex://fine']).rel.get('n')).toBe('ex://fine');
	});

	it('keeps the first of two lines for one name', () => {
		const lines = ['prefix p = https://p.org/', 'rel:e = p:e', 'rel:e = p:f'];
		expect(parse(lines).rel.get('e')).toBe('https://p.org/e');
		expect(parse(lines).errors).toEqual(['rel:e = p:f: mapped twice']);
	});
});

describe('N-Triples', () => {
	const text = ntriples(make(), options());
	const lines = text.split('\n');
	const ada = `<${B}People/Ada%20Lovelace.md>`;
	const cafe = `<${B}Projects/Caf%C3%A9>`;

	it('is marked, sorted, without repeats and the same every time', () => {
		expect(lines[0]).toBe('# generator: link-graph');
		expect(lines.at(-1)).toBe('');
		const triples = lines.slice(1, -1);
		expect(triples).toEqual([...new Set(triples)].sort());
		expect(ntriples(make(), options())).toBe(text);
		expect(text).not.toContain(cafe);
	});

	it('writes types, labels, links, self-links and missing notes', () => {
		for (const line of [
			`<${B}> <${RDFS}comment> "generator: link-graph" .`,
			`${ada} <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <${B}type#person> .`,
			`${ada} <${RDFS}label> "Ada Lovelace" .`,
			`${ada} <${B}rel#has%20part> ${ada} .`,
			`${ada} <${B}rel#body> <${B}unresolved#analytical%20engine> .`,
			`<${B}unresolved#analytical%20engine> <${RDFS}label> "Analytical Engine" .`,
			`<${B}Projects/Café%20%231.md> <${B}rel#owner> ${ada} .`,
		]) {
			expect(lines).toContain(line);
		}
	});

	it('types copied properties, and skips what is nested or empty', () => {
		const props = lines.flatMap((l) => {
			const found = /prop#(\S+)> (.*) \.$/.exec(l);
			return found ? [`${found[1]} ${found[2]}`] : [];
		});
		expect(props).toEqual([
			`active "false"^^<${XSD}boolean>`,
			`big "1.0E21"^^<${XSD}double>`,
			`born "1815"^^<${XSD}integer>`,
			'kind "person"',
			`ratio "1.5E0"^^<${XSD}double>`,
			'since "2026-12-18"',
			'tags "maths"',
			'tags "poet"',
		]);
		expect(ntriples(make({ copyProps: 'none' }), options())).not.toContain('prop#');
	});

	it('says nothing of excluded notes', () => {
		for (const out of [text, jsonld(make(), options())]) expect(out).not.toMatch(/Secret|Private/i);
	});

	it('escapes literals', () => {
		const graph = new MultiDirectedGraph();
		graph.addNode('a.md', { label: '"\\\n\r\t\b\f\u0001\u007f\u2028\ud800é' });
		expect(ntriples(graph, options())).toContain(
			'"\\"\\\\\\n\\r\\t\\b\\f\\u0001\\u007F\\u2028\ufffdé" .',
		);
	});

	it('uses mapped terms, merging links that then say the same', () => {
		const out = ntriples(make(), mapped);
		expect(out).toContain('<https://schema.org/Person>');
		const related = out.split('\n').filter((l) => l.includes('skos/core#related'));
		// `body` and `related` from Café to Ada are one, plus Ada's missing note.
		expect(related).toHaveLength(2);
		expect(out).not.toMatch(/rel#(body|related)/);
	});
});

describe('JSON-LD', () => {
	const parsed = JSON.parse(jsonld(make(), mapped));
	const node = (id: string) => parsed['@graph'].find((n: { '@id': string }) => n['@id'] === id);

	it('has a context without @vocab, keyed by compact IRIs', () => {
		expect(Object.keys(parsed['@context'])).toEqual([
			...['@base', 'label', 'rel', 'prop', 'type', 'xsd', 'schema', 'skos'],
			...['rel:has%20part', 'rel:owner', 'skos:related'],
		]);
		expect(parsed['@context']['@base']).toBe(B);
		expect(parsed['@context']['skos:related']).toEqual({ '@type': '@id' });
	});

	it('marks itself first, then lists nodes by @id with array values', () => {
		expect(parsed['@graph'][0]).toEqual({
			'@id': '',
			[`${RDFS}comment`]: 'generator: link-graph',
		});
		const ids = parsed['@graph'].map((n: { '@id': string }) => n['@id']);
		expect(ids).toEqual([...ids].sort());
		expect(node('People/Ada%20Lovelace.md')).toMatchObject({
			'@type': 'schema:Person',
			label: 'Ada Lovelace',
			'rel:has%20part': ['People/Ada%20Lovelace.md'],
			'prop:born': [{ '@value': '1815', '@type': `${XSD}integer` }],
			'prop:tags': [{ '@value': 'maths' }, { '@value': 'poet' }],
		});
		expect(node('Projects/Café%20%231.md')['skos:related']).toEqual(['People/Ada%20Lovelace.md']);
	});

	it('writes one node per line, or indented, with the same content', () => {
		const text = jsonld(make(), mapped);
		const lines = text.split('\n');
		expect(lines[1]).toBe('"@graph":[');
		expect(lines).toHaveLength(parsed['@graph'].length + 4);
		expect(jsonld(make(), mapped)).toBe(text);
		const pretty = jsonld(make(), mapped, true);
		expect(JSON.parse(pretty)).toEqual(parsed);
		expect(isOwnJsonld(text) && isOwnJsonld(pretty)).toBe(true);
	});

	it('gives a prefix that ends in no delimiter the prefix flag', () => {
		const text = jsonld(make(), options(['prefix n = https://x.org/ns_', 'rel:owner = n:owner']));
		expect(JSON.parse(text)['@context'].n).toEqual({ '@id': 'https://x.org/ns_', '@prefix': true });
	});
});

describe('ownership', () => {
	it('knows its own files and no others', () => {
		expect(isOwnNtriples(ntriples(make(), options()))).toBe(true);
		expect(isOwnNtriples('<a:b> <a:c> <a:d> .\n')).toBe(false);
		expect(isOwnNtriples('# generator: other\n')).toBe(false);
		expect(isOwnJsonld('{"@graph":[{"@id":"x"}]}')).toBe(false);
		expect(isOwnJsonld(jsonld(make(), options([], 'https://other.org/')))).toBe(true);
	});
});
