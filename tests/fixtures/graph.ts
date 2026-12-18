import { build, NoteCache } from '../../src/build';
import { DEFAULT_SETTINGS } from '../../src/options';
import { fakeSource, link, prop } from '../fake';

export const awkward = 'He said "a, b" <&>\n\tthen left \u00e9\u6f22\ud83d\ude00';

/** Parallel edges, a self-loop, an unresolved node, props, subpaths and awkward text. */
export const fixtureNotes: Record<string, NoteCache> = {
	'a.md': {
		frontmatter: { aliases: [awkward], kind: 'person', z: [1, 'x'], b: { y: 2, a: true } },
		frontmatterLinks: [prop('related', 'b#h1'), prop('related', 'b#^x')],
		links: [link('b'), link('a'), link('Missing & <co>')],
	},
	'b.md': {},
	'dir/c, "d" & <e>.md': { links: [link('a')] },
};

/**
 * GraphML's schema only allows name tokens as ids: no spaces or `/`. These notes keep
 * to that, with the awkward text left in labels.
 */
export const tokenNotes: Record<string, NoteCache> = {
	'a.md': {
		...fixtureNotes['a.md'],
		links: [link('b'), link('a'), link('Missing')],
	},
	'b.md': {},
};

export const fixtureGraph = (notes = fixtureNotes) =>
	build(fakeSource(notes), {
		...DEFAULT_SETTINGS,
		typeProperty: 'kind',
		copyProps: 'named',
		copyPropNames: ['z', 'b'],
		keepSubpath: true,
	});
