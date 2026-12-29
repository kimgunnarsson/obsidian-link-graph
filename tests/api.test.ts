import { describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/api';
import { build } from '../src/build';
import { DEFAULT_SETTINGS } from '../src/options';
import { fakeSource, link, prop } from './fake';

const source = fakeSource({
	'a.md': {
		links: [link('b'), link('b'), link('Not Yet.md'), link('secret')],
		frontmatterLinks: [prop('about.0', 'b')],
		frontmatter: { type: 'idea' },
	},
	'b.md': {},
	'secret.md': { links: [link('a')] },
});
const graph = build(source, { ...DEFAULT_SETTINGS, typeProperty: 'type', exclude: ['secret'] });
const host = {
	graph: () => graph,
	resolve: (path: string, from: string) => source.resolve(path, from)?.path ?? null,
	parseLink: source.parseLink,
	subscribe: vi.fn(() => () => {}),
};
const api = createApi(host);

describe('the API', () => {
	it('describes a note', () => {
		expect(api.note('a.md')).toEqual({
			key: 'a.md', label: 'a', type: 'idea', unresolved: false, attachment: false,
		});
		expect(api.note('unresolved:not yet')).toMatchObject({ unresolved: true, type: null });
	});

	it('gives the links in both directions', () => {
		expect(api.links('b.md')).toHaveLength(2);
		expect(api.links('b.md')).toContainEqual({ source: 'a.md', target: 'b.md', rel: 'body', count: 2 });
		expect(api.links('b.md')).toContainEqual({ source: 'a.md', target: 'b.md', rel: 'about', count: 1 });
	});

	it('does not know excluded notes', () => {
		expect(api.note('secret.md')).toBeNull();
		expect(api.links('secret.md')).toEqual([]);
		expect(api.target('secret', 'a.md')).toBeNull();
		expect(api.links('a.md').some((l) => l.target === 'secret.md')).toBe(false);
	});

	it('finds where a link leads', () => {
		expect(api.target('b#Heading', 'a.md')).toBe('b.md');
		expect(api.target('#Heading', 'a.md')).toBe('a.md');
		expect(api.target('NOT yet', 'a.md')).toBe('unresolved:not yet');
		expect(api.target('Never mentioned', 'a.md')).toBeNull();
	});

	it('hands out copies', () => {
		api.links('b.md')[0]!.rel = 'changed';
		api.note('b.md')!.label = 'changed';
		expect(api.links('b.md').map((l) => l.rel)).not.toContain('changed');
		expect(api.note('b.md')!.label).toBe('b');
	});

	it('is empty before the first build', () => {
		const early = createApi({ ...host, graph: () => null });
		expect(early.ready()).toBe(false);
		expect(early.note('a.md')).toBeNull();
		expect(early.target('b', 'a.md')).toBeNull();
	});
});
