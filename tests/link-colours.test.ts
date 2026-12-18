import { describe, expect, it, vi } from 'vitest';
import { build } from '../src/build';
import { PALETTE } from '../src/groups';
import { FOCUS, Lit, Slots } from '../src/highlight';
import { planLayout } from '../src/layout';
import { edgeTone, linkRows, relTones } from '../src/link-colours';
import { DEFAULT_SETTINGS } from '../src/options';
import { LINE_COLOUR } from '../src/sigma-adapter';
import { createGraphViewClass } from '../src/view';
import { displayGraph, viewOptions } from '../src/view-model';
import { fakeSource, link, prop } from './fake';

vi.mock('obsidian', () => ({ BasesView: class {}, ItemView: class {}, Platform: {} }));

const graph = build(
	fakeSource({
		'a.md': { frontmatterLinks: [prop('up', 'b'), prop('owner', 'b')], links: [link('b')] },
		'b.md': { links: [link('a')] },
		'c.md': { frontmatterLinks: [prop('about', 'd')] },
		'd.md': {},
	}),
	DEFAULT_SETTINGS,
);
const show = (colourLinks: boolean, rels: string[] = []) => {
	const options = { ...viewOptions(() => undefined), colourLinks, rels };
	const display = displayGraph(['a.md', 'b.md'], graph, options);
	if (display.tooLarge) throw new Error('too large');
	return display;
};

describe('link colours', () => {
	it('come from the name, whatever else the vault has, text links having none', () => {
		const tones = relTones(['up', 'body', 'owner', 'embed', 'about', 'up']);
		expect([...tones.keys()]).toEqual(['about', 'owner', 'up']);
		expect(new Set(tones.values()).size).toBe(3);
		// One on its own has its own colour; others move it only by sharing that.
		const alone = (rel: string) => relTones([rel]).get(rel);
		const names = ['author', 'parent', 'project', 'related', 'source', 'topic'];
		for (const added of names) {
			const after = relTones(['about', 'owner', 'up', added]);
			const moved = [...tones].filter(([rel, tone]) => after.get(rel) !== tone);
			if (![...tones.values()].includes(alone(added)!)) expect(moved, added).toEqual([]);
		}
		const full = relTones(Array.from({ length: PALETTE.length }, (_, i) => `r${i}`));
		expect(new Set(full.values()).size).toBe(PALETTE.length);
		expect(relTones(Array.from({ length: 20 }, (_, i) => `r${i}`)).size).toBe(20);
		expect(edgeTone(['up', 'body', 'owner'], tones)).toBe(tones.get('owner'));
		expect(edgeTone(['body', 'embed'], tones)).toBeUndefined();
	});

	it('keep a type’s colour when others are filtered out or out of sight', () => {
		const tones = relTones(['about', 'owner', 'up']);
		expect(show(true).edges).toEqual([
			{
				source: 'a.md',
				target: 'b.md',
				rels: ['body', 'owner', 'up'],
				tone: tones.get('owner'),
			},
			{ source: 'b.md', target: 'a.md', rels: ['body'] },
		]);
		expect(show(true, ['up']).edges).toEqual([
			{ source: 'a.md', target: 'b.md', rels: ['up'], tone: tones.get('up') },
		]);
	});

	it('change nothing when off', () => {
		expect(show(false).edges).toEqual([
			{ source: 'a.md', target: 'b.md' },
			{ source: 'b.md', target: 'a.md' },
		]);
		const laid = planLayout(show(false).nodes, show(false).edges).finish();
		expect(laid.mapEdges((_, attributes) => attributes)).toEqual([{}, {}]);
	});

	it('list each line once, under the type that colours it', () => {
		const tones = relTones(['about', 'owner', 'up']);
		const rows = linkRows(
			[
				{ key: '1', source: 'a', target: 'b', rels: ['body', 'up', 'owner'] },
				{ key: '2', source: 'b', target: 'a', rels: ['body'] },
				{ key: '3', source: 'c', target: 'a', rels: ['about'] },
			],
			tones,
		);
		expect(rows).toEqual([
			{ name: 'about', tone: tones.get('about'), edges: ['3'], nodes: ['c', 'a'] },
			{ name: 'owner', tone: tones.get('owner'), edges: ['1'], nodes: ['a', 'b'] },
			{ name: 'Text links', tone: null, edges: ['2'], nodes: ['b', 'a'] },
		]);
		expect(linkRows([], tones)).toEqual([]);
	});

	it('draw a line as the shader has it, and as before where nothing keeps its colour', () => {
		// `LINE_COLOUR`, for one channel.
		const mix = (a: number, b: number, t: number) => a + (b - a) * t;
		const drawn = (member: number, accent: number, tint?: number) => {
			const [line, text, focused] = [10, 200, 90];
			const plain = line + (text - line) * Math.max(member - accent, 0);
			return mix(tint ?? plain, focused, accent);
		};
		for (const member of [0, 0.25, 0.5, 1]) {
			expect(drawn(member, member)).toBe(mix(10, 90, member));
		}
		expect([drawn(1, 0), drawn(1, 0, 40), drawn(1, 1, 40)]).toEqual([200, 40, 90]);
	});

	it('make a legend row for each, which lights its links in their own colours', () => {
		const listeners: Record<string, () => void>[] = [];
		const texts: string[] = [];
		const element = () => {
			const on: Record<string, () => void> = {};
			return {
				createSpan: ({ text }: { text?: string }) => {
					if (text) texts.push(text);
					return { setCssProps: () => {} };
				},
				addEventListener: (type: string, listener: () => void) => (on[type] = listener),
				on,
			};
		};
		const View = createGraphViewClass({} as never);
		const hovered: (string | null)[] = [];
		const lit = new Map<string, Lit>();
		const view = Object.assign(Object.create(View.prototype) as object, {
			links: [
				{ name: 'up', tone: 'blue', edges: ['1'], nodes: ['a', 'b'] },
				{ name: 'Text links', tone: null, edges: ['2'], nodes: ['b', 'c'] },
			],
			palette: { blue: 'rgb(0, 0, 255)' },
			legendRows: {
				createDiv: ({ cls }: { cls: string }) => {
					const made = element();
					if (cls === 'link-graph-legend-row') listeners.push(made.on);
					return made;
				},
			},
			lit,
			hover: (id: string | null) => hovered.push(id),
		}) as unknown as { showLinkTypes(): void };
		view.showLinkTypes();
		expect(texts).toEqual(['up', 'Text links']);
		listeners[1]!.mouseenter!();
		const layer = lit.get(hovered[0]!)!;
		expect([[...layer.edges], [...layer.nodes], layer.keep]).toEqual([['2'], ['b', 'c'], true]);
		listeners[1]!.mouseleave!();
		expect(hovered.at(-1)).toBeNull();
	});

	it('give way to the accent only for what does not keep them, such as a path', () => {
		const lit = (keep: boolean): Lit => ({
			focus: new Set(),
			nodes: new Set(),
			edges: new Set(['e']),
			keep,
		});
		const slots = new Slots();
		slots.update([
			{ key: 'hover', weight: 0.5, lit: lit(true) },
			{ key: 'path', weight: 0.25, lit: lit(false) },
		]);
		expect([...slots.weights].slice(0, 2)).toEqual([0.5, 0.25]);
		expect([...slots.accents].slice(0, 2)).toEqual([0, 0.25]);
		expect(slots.edges.get('e')! & ((1 << FOCUS) - 1)).toBe(3);
		slots.reset();
		// A plain link kept in its own colour brightens by what is lit but not accented.
		const share = (keep: boolean) => {
			slots.reset();
			slots.update([{ key: 'hover', weight: 0.5, lit: lit(keep) }]);
			return slots.stance(slots.edges.get('e')!).member - slots.accents[0]!;
		};
		expect([share(true), share(false)]).toEqual([0.5, 0]);
		expect(LINE_COLOUR).toContain('(u_text - u_line) * max(member - accent, 0.0)');
		expect(LINE_COLOUR).toContain('tinted ? v_tint : plain, u_focused, accent');
		slots.reset();
		expect([...slots.accents].every((value) => value === 0)).toBe(true);
	});
});
