import { build } from '../../src/build';
import { DEFAULT_SETTINGS, Settings } from '../../src/options';
import { fakeSource, link, prop } from '../fake';

const awkward =
	'Notes/Cafe\u0301 #1 ?%[](){}|^`&+=;@,$!*\'<>"\\\u00a0\u202e\u{1f680}:x.md';

/** Names that are awkward in an IRI: spaces, `%20`, `..`, lone surrogates and the rest. */
export const tortureGraph = () =>
	build(
		fakeSource({
			[awkward]: {
				frontmatter: {
					kind: 'person',
					'a b/c': ['q"\\\n\t\u0001\u2028', 1.5, 2, true, 1e21, '2026-01-01', { no: 1 }],
				},
				frontmatterLinks: [prop('has part', 'B'), prop('@id', 'B'), prop('related', 'B')],
				links: [link('B'), link('Missing #2')],
			},
			'B.md': {},
		}),
		{ ...DEFAULT_SETTINGS, typeProperty: 'kind', copyProps: 'all' },
	);

export const oddNamesGraph = () =>
	build(
		fakeSource({
			' a .md': {
				frontmatter: { kind: 'x:y/z #', '@type': 'v', '..': -0, big: 2 ** 60, small: [-1e-7, 0.1 + 0.2, 100.5] },
				frontmatterLinks: [
					...['x:y', 'a/b', 'foo#bar', '1st', 'Ägare', '..', '%20', 'label', 'type', 'xsd'].map(
						(rel) => prop(rel, 'a%20'),
					),
				],
				links: [link('../up'), link('lone\ud800'), link('//host'), link('日本語 ノート')],
			},
			'a%20.md': { frontmatter: { kind: 'rel' }, links: [link(' a ')] },
			'x/../y.md': { links: [link('a%20')] },
			'lone\ud800.md': {},
			'People/e\u0301.md': {},
		}),
		{ ...DEFAULT_SETTINGS, typeProperty: 'kind', copyProps: 'all' },
	);

/** Settings that map onto other vocabularies, the awkward ways included. */
export const mappedSettings: Partial<Settings> = {
	ldMappings: [
		'prefix skos = http://www.w3.org/2004/02/skos/core#',
		'prefix odd = https://example.org/ns_',
		'prefix deep = https://example.org/ns_deep/',
		'prefix u = urn:example:',
		'rel:body = skos:related',
		'rel:related = skos:related',
		'rel:@id = odd:id',
		'rel:has part = https://example.org/ns_deep/a/b',
		'rel:x:y = u:x:y',
		'rel:a/b = urn:other:thing',
		'rel: foo#bar = https://other.example/p?q=1#frag',
		'rel:1st = u:first',
		'type:person = https://schema.org/Person',
		'type:rel = skos:related',
		'type:x:y/z # = odd:t',
	],
	baseIri: 'https://example.org:8080/v%20w/é/',
};
