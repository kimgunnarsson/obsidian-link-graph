import Graph, { MultiDirectedGraph } from 'graphology';
import { describe, expect, it } from 'vitest';
import { relFromKey } from '../src/build';
import { withoutBuiltAt } from '../src/serialise';
import { exportJson, fakeSource, link, Output, prop, run } from './fake';

const edges = (o: Output) =>
	o.edges.map((e) => `${e.source}>${e.target}:${e.attributes.rel}*${e.attributes.count}`).sort();
const keys = (o: Output) => o.nodes.map((n) => n.key);
const node = (o: Output, key: string) => o.nodes.find((n) => n.key === key)!.attributes;

describe('edges', () => {
	it.each(['related', 'related.0', 'related.12'])('derives rel from %s', (key) => {
		expect(relFromKey(key)).toBe('related');
		const o = run({ 'a.md': { frontmatterLinks: [prop(key, 'b')] }, 'b.md': {} });
		expect(edges(o)).toEqual(['a.md>b.md:related*1']);
	});

	it('keeps dots that are not list positions', () => {
		expect(relFromKey('v1.note')).toBe('v1.note');
		expect(relFromKey('a.0.1')).toBe('a');
	});

	it('separates property, body and embed edges', () => {
		const notes = {
			'a.md': {
				frontmatterLinks: [prop('up', 'b')],
				links: [link('b')],
				embeds: [link('b')],
			},
			'b.md': {},
		};
		expect(edges(run(notes))).toEqual(['a.md>b.md:body*1', 'a.md>b.md:up*1']);
		expect(edges(run(notes, { embeds: true }))).toContain('a.md>b.md:embed*1');
		expect(edges(run(notes, { bodyLinks: false }))).toEqual(['a.md>b.md:up*1']);
		expect(edges(run(notes, { propertyLinks: false }))).toEqual(['a.md>b.md:body*1']);
		expect(edges(run(notes, { linkProperties: ['other'] }))).toEqual(['a.md>b.md:body*1']);
	});

	it('merges identical links and counts them', () => {
		const o = run({
			'a.md': {
				frontmatterLinks: [prop('r.0', 'b'), prop('r.1', 'b.md')],
				links: [link('b'), link('b'), link('B')],
			},
			'b.md': {},
		});
		expect(edges(o)).toEqual(['a.md>b.md:body*3', 'a.md>b.md:r*2']);
		expect(new Set(o.edges.map((e) => e.key)).size).toBe(2);
	});

	it('collapses heading and block links onto the note', () => {
		const notes = {
			'a.md': { links: [link('b#Head'), link('b#^abc'), link('b'), link('#Own')] },
			'b.md': {},
		};
		const plain = run(notes);
		expect(edges(plain)).toEqual(['a.md>a.md:body*1', 'a.md>b.md:body*3']);
		expect(plain.edges.every((e) => !('subpaths' in e.attributes))).toBe(true);
		const kept = run(notes, { keepSubpath: true });
		const toB = kept.edges.find((e) => e.target === 'b.md')!;
		expect(toB.attributes.subpaths).toEqual(['#Head', '#^abc']);
	});

	it('adds unresolved nodes, or drops them when off', () => {
		const notes = { 'a.md': { links: [link('Some Name#x')] } };
		const o = run(notes);
		expect(node(o, 'unresolved:some name')).toEqual({ label: 'Some Name', unresolved: true });
		expect(o.attributes.counts).toEqual({ nodes: 2, edges: 1, unresolved: 1 });
		const off = run(notes, { unresolved: false });
		expect(keys(off)).toEqual(['a.md']);
		expect(off.edges).toEqual([]);
	});

	it('keeps a note whose cache is missing', () => {
		expect(keys(run({ 'a.md': null }))).toEqual(['a.md']);
	});
});

describe('exclusion', () => {
	const notes = {
		'a.md': {
			frontmatterLinks: [prop('up', 'private/s')],
			links: [link('private/s'), link('s'), link('private/ghost')],
		},
		'private/s.md': { links: [link('a'), link('only in secret')] },
	};

	it('removes the node, its edges both ways and its unresolved links', () => {
		const json = exportJson(fakeSource(notes), { exclude: ['private'] });
		const o = JSON.parse(json) as Output;
		expect(keys(o)).toEqual(['a.md']);
		expect(o.edges).toEqual([]);
		expect(json).not.toMatch(/private|secret|ghost/);
	});

	it('wins over inclusion', () => {
		const o = run(notes, { include: ['private'], exclude: ['private/s.md'] });
		expect(o.nodes).toEqual([]);
	});

	it('leaves links to excluded notes out of copied properties, type and label', () => {
		const json = exportJson(
			fakeSource({
				'a.md': {
					frontmatter: {
						aliases: ['[[private/s]]', 'Shown'],
						kind: '[[private/s]]',
						up: ['[[private/s]]', '[[b]]'],
					},
					frontmatterLinks: [
						prop('aliases.0', 'private/s'),
						prop('kind', 'private/s'),
						prop('up.0', 'private/s'),
						prop('up.1', 'b'),
					],
				},
				'b.md': {},
				'private/s.md': {},
			}),
			{ exclude: ['private'], copyProps: 'all', typeProperty: 'kind' },
		);
		expect(json).not.toContain('private');
		const a = node(JSON.parse(json) as Output, 'a.md');
		expect(a.label).toBe('Shown');
		expect(a.props.up).toEqual(['[[b]]']);
	});
});

describe('nodes', () => {
	it('labels from the first alias, else the file name', () => {
		const o = run({
			'a.md': { frontmatter: { aliases: ['First', 'Second'] } },
			'dir/b.md': { frontmatter: { aliases: [] } },
			'c.md': { frontmatter: { aliases: 'Only' } },
		});
		expect(node(o, 'a.md').label).toBe('First');
		expect(node(o, 'dir/b.md').label).toBe('b');
		expect(node(o, 'c.md').label).toBe('Only');
	});

	it('takes the type from the named property and counts it', () => {
		const notes = { 'a.md': { frontmatter: { kind: 'person' } }, 'b.md': {} };
		const o = run(notes, { typeProperty: 'kind' });
		expect(node(o, 'a.md').type).toBe('person');
		expect('type' in node(o, 'b.md')).toBe(false);
		expect(o.attributes.nodeTypes).toEqual({ person: 1 });
		expect('type' in node(run(notes), 'a.md')).toBe(false);
	});

	it('copies no, named or all properties', () => {
		const notes = { 'a.md': { frontmatter: { x: 1, y: { b: 2, a: 1 } } } };
		expect('props' in node(run(notes), 'a.md')).toBe(false);
		expect(node(run(notes, { copyProps: 'named', copyPropNames: ['x', 'z'] }), 'a.md').props)
			.toEqual({ x: 1 });
		expect(node(run(notes, { copyProps: 'all' }), 'a.md').props).toEqual(notes['a.md'].frontmatter);
	});

	it('leaves attachments out unless turned on', () => {
		const notes = { 'a.md': { links: [link('img.png')], embeds: [link('img.png')] }, 'img.png': null };
		const off = run(notes, { embeds: true });
		expect(keys(off)).toEqual(['a.md']);
		expect(off.edges).toEqual([]);
		const on = run(notes, { embeds: true, attachments: true });
		expect(node(on, 'img.png')).toEqual({ label: 'img.png', unresolved: false, attachment: true });
		expect(edges(on)).toEqual(['a.md>img.png:body*1', 'a.md>img.png:embed*1']);
	});
});

describe('output', () => {
	const a = {
		frontmatter: { x: 1, y: 2 },
		frontmatterLinks: [prop('up', 'b'), prop('down', 'c')],
		links: [link('z'), link('b')],
	};
	const forward = { 'a.md': a, 'b.md': { links: [link('a')] }, 'c.md': {} };
	const backward = {
		'c.md': {},
		'b.md': { links: [link('a')] },
		'a.md': {
			frontmatter: { y: 2, x: 1 },
			frontmatterLinks: [...a.frontmatterLinks].reverse(),
			links: [...a.links].reverse(),
		},
	};
	const json = exportJson(fakeSource(forward), { copyProps: 'all' });

	it('is sorted and the same byte for byte for the same input', () => {
		expect(exportJson(fakeSource(backward), { copyProps: 'all' })).toBe(json);
		const o = JSON.parse(json) as Output;
		expect(keys(o)).toEqual([...keys(o)].sort());
		const edgeKeys = o.edges.map((e) => e.key);
		expect(edgeKeys).toEqual([...edgeKeys].sort());
		expect(o.attributes.edgeRels).toEqual({ body: 3, down: 1, up: 1 });
	});

	it('compares without builtAt, compact or pretty', () => {
		for (const pretty of [false, true]) {
			const at = (time: string) => exportJson(fakeSource(forward), {}, time, pretty);
			expect(at('2026-01-01')).not.toBe(at('2027-01-01'));
			expect(withoutBuiltAt(at('2026-01-01'))).toBe(withoutBuiltAt(at('2027-01-01')));
		}
		expect(withoutBuiltAt(json)).not.toBe(
			withoutBuiltAt(exportJson(fakeSource({ 'a.md': {} }))),
		);
	});

	it('loads with graphology', () => {
		const data = JSON.parse(json);
		for (const graph of [Graph.from(data), MultiDirectedGraph.from(data)]) {
			expect(graph.order).toBe(data.nodes.length);
			expect(graph.size).toBe(data.edges.length);
			expect(graph.type).toBe('directed');
			expect(graph.multi).toBe(true);
		}
	});
});

describe('unresolved spelling', () => {
	it('merges case and .md variants, labelled by the lowest spelling', () => {
		const o = run({
			'b.md': { links: [link('foo')] },
			'a.md': { links: [link('Foo.md'), link('FOO')] },
		});
		expect(keys(o)).toEqual(['a.md', 'b.md', 'unresolved:foo']);
		expect(node(o, 'unresolved:foo').label).toBe('FOO');
		expect(edges(o)).toEqual(['a.md>unresolved:foo:body*2', 'b.md>unresolved:foo:body*1']);
	});
});

describe('unresolved label', () => {
	it.each([
		['foo', 'Foo'],
		['Foo', 'foo'],
	])('does not depend on which note links first (%s, %s)', (first, second) => {
		const o = run({ 'a.md': { links: [link(first)] }, 'b.md': { links: [link(second)] } });
		expect(node(o, 'unresolved:foo').label).toBe('Foo');
	});
});

describe('unquoted YAML links', () => {
	it('are left out of copied properties when they point at excluded notes', () => {
		const json = exportJson(
			fakeSource({
				'a.md': {
					frontmatter: {
						one: [['private/s']],
						many: [[['s|Alias']], [['b']], 'text'],
						ghost: [['private/ghost']],
						matrix: [[1, 2]],
					},
				},
				'b.md': {},
				'private/s.md': {},
			}),
			{ exclude: ['private'], copyProps: 'all' },
		);
		expect(json).not.toMatch(/private|Alias/);
		expect(node(JSON.parse(json) as Output, 'a.md').props).toEqual({
			many: [[['b']], 'text'],
			matrix: [[1, 2]],
		});
	});
});

describe('include list and attachments', () => {
	it('drops edges to notes outside the include list', () => {
		const o = run(
			{ 'in/a.md': { links: [link('out'), link('in/b')] }, 'in/b.md': {}, 'out.md': {} },
			{ include: ['in'] },
		);
		expect(keys(o)).toEqual(['in/a.md', 'in/b.md']);
		expect(edges(o)).toEqual(['in/a.md>in/b.md:body*1']);
	});

	it('drops an excluded attachment when attachments are on', () => {
		const o = run(
			{ 'a.md': { links: [link('private/img.png')] }, 'private/img.png': null },
			{ attachments: true, exclude: ['private'] },
		);
		expect(keys(o)).toEqual(['a.md']);
		expect(o.edges).toEqual([]);
	});
});

describe('order and property link forms', () => {
	it('ignores nested key order and the order of subpaths across notes', () => {
		const make = (nested: object, one: string[], two: string[]) =>
			exportJson(
				fakeSource({
					'a.md': { frontmatter: { n: nested }, links: one.map(link) },
					'c.md': { links: two.map(link) },
					'b.md': {},
				}),
				{ copyProps: 'all', keepSubpath: true },
			);
		const first = make({ x: { p: 1, q: 2 }, y: 3 }, ['b#B', 'b#A'], ['b#D', 'b#C']);
		const second = make({ y: 3, x: { q: 2, p: 1 } }, ['b#A', 'b#B'], ['b#C', 'b#D']);
		expect(second).toBe(first);
		expect((JSON.parse(first) as Output).edges.map((e) => e.attributes.subpaths)).toEqual(
			expect.arrayContaining([
				['#A', '#B'],
				['#C', '#D'],
			]),
		);
	});

	it('keeps subpaths of property links', () => {
		const o = run(
			{ 'a.md': { frontmatterLinks: [prop('up', 'b#^x')] }, 'b.md': {} },
			{ keepSubpath: true },
		);
		expect(o.edges[0]!.attributes).toEqual({ count: 1, rel: 'up', subpaths: ['#^x'] });
	});

	it('scrubs a property link written with an alias', () => {
		const o = run(
			{
				'a.md': {
					frontmatter: { up: '[[s|Friendly]]', also: 'see [[b|B]]' },
					frontmatterLinks: [
						{ key: 'up', link: 's', original: '[[s|Friendly]]' },
						{ key: 'also', link: 'b', original: '[[b|B]]' },
					],
				},
				'b.md': {},
				'private/s.md': {},
			},
			{ exclude: ['private'], copyProps: 'all' },
		);
		expect(node(o, 'a.md').props).toEqual({ also: 'see [[b|B]]' });
		expect(edges(o)).toEqual(['a.md>b.md:also*1']);
	});
});
