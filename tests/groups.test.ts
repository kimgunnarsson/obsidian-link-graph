import { describe, expect, it, vi } from 'vitest';
import {
	baseGroups,
	BasesGroup,
	colouring,
	coreGroups,
	CoreWatch,
	Note,
	PALETTE,
	parseQuery,
	rgbColour,
} from '../src/groups';

/** As `groupedData` has them: a missing property is a key without a value. */
const group = (key: string | null, ...paths: string[]): BasesGroup => ({
	key: { toString: () => key ?? 'null' },
	hasKey: () => key !== null,
	entries: paths.map((path) => ({ file: { path } })),
});

const note = (path: string, more: Partial<Note> = {}): Note => ({
	path,
	name: path.slice(path.lastIndexOf('/') + 1),
	tags: [],
	frontmatter: {},
	...more,
});
const alpha = note('Projects/Alpha.md', {
	tags: ['#proj/alpha', '#Mixed'],
	frontmatter: { Type: ['hub', 'person'], rank: 3 },
});
const home = note('Home.md', { frontmatter: { type: 'hub' } });
const yet = note('Not Written Yet.md');
const matches = (query: string, ...notes: Note[]) => {
	const match = parseQuery(query);
	if (!match) throw new Error(`unsupported: ${query}`);
	return notes.map((each) => match(each));
};

describe('baseGroups', () => {
	it('gives colours by group order, cycling, and none to "no value"', () => {
		const keys = Array.from({ length: 10 }, (_, i) => group(`g${i}`, `${i}.md`));
		const found = baseGroups([...keys, group(null, 'x.md')]);
		expect(found.map((g) => g.palette)).toEqual([...PALETTE, PALETTE[0], PALETTE[1], null]);
		expect(found[10]).toEqual({ name: null, palette: null, paths: ['x.md'] });
	});

	it('keeps a list value and an empty string as groups of their own', () => {
		const found = baseGroups([group('', 'a.md'), group('hub, person', 'b.md')]);
		expect(found.map((g) => g.name)).toEqual(['', 'hub, person']);
	});

	it('has none for an ungrouped base', () => {
		expect(baseGroups([group(null, 'a.md', 'b.md')])).toEqual([]);
		expect(baseGroups([])).toEqual([]);
	});
});

describe('parseQuery', () => {
	it('matches path: against the whole path, in any case', () => {
		for (const query of ['path:jects', 'path:projects', 'path:Projects/', 'path:"cts/Al"']) {
			expect(matches(query, alpha, home)).toEqual([true, false]);
		}
	});

	it('matches file: against the name with its extension', () => {
		expect(matches('file:pha', alpha, home)).toEqual([true, false]);
		expect(matches('file:Alpha.md', alpha)).toEqual([true]);
		expect(matches('file:Projects', alpha)).toEqual([false]);
	});

	it('matches a tag and those nested in it, by whole segments', () => {
		for (const query of ['tag:proj', 'tag:#proj', 'tag:#mixed', 'tag:proj/alpha']) {
			expect(matches(query, alpha, home)).toEqual([true, false]);
		}
		expect(matches('tag:#pro', alpha)).toEqual([false]);
	});

	it('matches a property, or any item of a list', () => {
		expect(matches('[type:hub]', alpha, home, yet)).toEqual([true, true, false]);
		expect(matches('[type:"Person"]', alpha, home)).toEqual([true, false]);
		expect(matches('[rank:3]', alpha, home)).toEqual([true, false]);
	});

	it('takes OR, side by side as AND, -, and parentheses', () => {
		expect(matches('path:Projects OR path:Home', alpha, home, yet)).toEqual([
			true,
			true,
			false,
		]);
		expect(matches('path:Projects path:Alpha', alpha, home)).toEqual([true, false]);
		expect(matches('-path:Projects', alpha, home)).toEqual([false, true]);
		expect(matches('(path:Projects OR path:Home) -tag:#proj', alpha, home)).toEqual([
			false,
			true,
		]);
		// OR binds loosest.
		expect(matches('path:Home OR path:Projects tag:none', alpha, home)).toEqual([false, true]);
		expect(matches('-(path:Projects OR path:Home)', alpha, yet)).toEqual([false, true]);
	});

	it('gives up on anything that would need the content, or that it cannot read', () => {
		for (const query of [
			'zebra',
			'"zebra and"',
			'path:Projects Lovelace',
			'path:Projects or path:Home',
			'content:x',
			'line:(a b)',
			'section:x',
			'/re/',
			'path:/Al.*/',
			'path:(a OR b)',
			'[type]',
			'[type:null]',
			'[type:hub OR person]',
			'Path:Projects',
			'- path:x',
			'[type:/h.b/]',
			'[type:"/h.b/"]',
			'[/ty/:hub]',
			'/path:x',
			'path:/Al.ha',
			'path:/(Projects',
			'path://Projects',
			'path:/Projects/Alpha',
			'path:/Projects path:Alpha',
			'path:/Projects OR path:Home',
			'(path:/Projects)',
			'path:-Home',
			'path:<a',
			'tag:"probe"',
			'tag:/probe',
			'[type:-hub]',
			'[rank:>4]',
			'[type:"null"]',
			'[type:hu b]',
			'[type:]',
			'(path:a',
			'path:a)',
			'path:a OR',
			'OR path:a',
			'-',
			'()',
			'path:',
			'',
		]) {
			expect(parseQuery(query), query).toBeNull();
		}
	});
});

describe('as core search does it', () => {
	const number = (rank: unknown) => note('n.md', { frontmatter: { rank } });
	const titled = (title: unknown) => note('t.md', { frontmatter: { title } });

	it('reads a leading slash as plain text where a regular expression would agree', () => {
		for (const query of [
			'path:/Projects',
			'path:/jects',
			'path:/Projects/',
			'-path:Home path:/projects',
			'path:/Projects/ file:Alpha',
			'file:/Alpha',
		]) {
			expect(matches(query, alpha, home), query).toEqual([true, false]);
		}
		expect(matches('-path:/Projects', alpha, home)).toEqual([false, true]);
		expect(matches('path:Projects/', alpha)).toEqual([true]);
	});

	it('looks for part of a number', () => {
		const found = [5, 15, -5, '5', [1, 50], 1, true, null, ''].map(number);
		expect(matches('[rank:5]', ...found)).toEqual(
			[true, true, true, true, true, false, false, false, false],
		);
		expect(matches('[rank:5.0]', number(5))).toEqual([false]);
		expect(matches('[rank:tru]', number(true))).toEqual([true]);
	});

	it('takes a quoted value as whole words, and an empty one as nothing', () => {
		const found = [5, -5, 15, [1, 50], '5'].map(number);
		expect(matches('[rank:"5"]', ...found)).toEqual([true, true, false, false, true]);
		const names = ['the hub-page', 'snake_Hub_case', 'hubbub', 'a.b (c)'].map(titled);
		expect(matches('[title:"hub"]', ...names)).toEqual([true, true, false, false]);
		expect(matches('[title:".b"]', names[3]!)).toEqual([true]);
		expect(matches('[title:"ub-pa"]', names[0]!)).toEqual([false]);
		expect(matches('[rank:""]', number(''), number(5))).toEqual([false, false]);
	});

	// Each as `obsidian search` answered it in the app; see API-NOTES.
	const vault = Object.entries({
		person: { type: 'person' },
		super: { type: 'superperson' },
		words: { type: 'the person here' },
		typename: { typename: 'person' },
		spaced: { 'my type': 'person' },
		upper: { Type: 'Person' },
		list: { type: ['place', 'person'] },
		colon: { 'a:b': 'person' },
		padded: { ' type ': 'person' },
		hyphen: { type: 'the-person-x' },
	}).map(([name, frontmatter]) => note(`${name}.md`, { frontmatter }));
	const found = (query: string) =>
		matches(query, ...vault).flatMap((hit, i) => (hit ? [vault[i]!.name.slice(0, -3)] : []));
	const whole = ['person', 'words', 'upper', 'list', 'hyphen'];
	const part = ['person', 'super', 'words', 'upper', 'list', 'hyphen'];
	const anyName = [
		...['person', 'super', 'words', 'typename', 'spaced'],
		...['upper', 'list', 'padded', 'hyphen'],
	];

	it.each<[string, string[]]>([
		['["type":"person"]', whole],
		['["type": "person"]', whole],
		['["type" :"person"]', whole],
		['[ "type" : "person" ]', whole],
		['["TYPE":"PERSON"]', whole],
		['["type":person]', part],
		['[ "type":person]', part],
		['["type":person ]', part],
		['["Type":person]', part],
		['["type":pers]', part],
		['["type":"pers"]', []],
		['["type":"the person"]', ['words']],
		['["typ":"person"]', []],
		['["ype":person]', []],
		['["type ":person]', []],
		['[" type ":person]', ['padded']],
		['["my type":person]', ['spaced']],
		['["y ty":person]', []],
		['["a:b":person]', ['colon']],
		['["type":"-person"]', ['hyphen']],
		['[type: person]', anyName],
		['[ type :person ]', anyName],
		['[typ:person]', anyName],
		['[my type:person]', ['spaced']],
	])('matches %s as core does', (query, expected) => {
		expect(found(query).sort()).toEqual([...expected].sort());
	});

	it('skips the quoted-name forms it does not read', () => {
		for (const query of [
			'["type"]',
			'["type":null]',
			'["type":"null"]',
			'["":person]',
			'[" ":x]',
			'["a]b":x]',
			'["a[b":x]',
			'["a\tb":x]',
			'["a\u0085b":x]',
			'["type":a:b]',
			'[type:a:b]',
			'[a:b:person]',
			'["/ty/":person]',
			'["say \\"hi\\"":person]',
			'["type""x":person]',
			'[ty"pe":person]',
			'["type":"person" "place"]',
			'["type":"person"x]',
			'["type":the person]',
			'["type":(person)]',
			'["type":person OR place]',
			'["type":-person]',
			'["type":/pers/]',
			'["type":"/pers/"]',
			`["${'a'.repeat(1000)}":b]`,
		]) {
			expect(parseQuery(query), query).toBeNull();
		}
	});

	it('takes part of a property’s name', () => {
		expect(matches('[an:5]', number(5))).toEqual([true]);
		expect(matches('[ankh:5]', number(5))).toEqual([false]);
	});

	it('skips, without failing, what is too long or too deep', () => {
		const deep = (open: string, close: string, n: number) =>
			`${open.repeat(n)}path:a${close.repeat(n)}`;
		for (const query of [
			deep('(', ')', 60),
			deep('-', '', 60),
			deep('(', ')', 20000),
			deep('-', '', 50000),
			`path:${'a'.repeat(1000)}`,
			`[a:${' '.repeat(8000)}b]`,
		]) {
			expect(parseQuery(query)).toBeNull();
		}
		expect(parseQuery(deep('(', ')', 20))).not.toBeNull();
		const found = coreGroups(
			JSON.stringify({
				colorGroups: [deep('(', ')', 20000), 'path:a'].map((query) => ({
					query,
					color: { rgb: 1 },
				})),
			}),
		);
		expect(found.map((g) => g.match !== null)).toEqual([false, true]);
	});
});

describe('CoreWatch', () => {
	const json = (query: string) => JSON.stringify({ colorGroups: [{ query, color: { rgb: 1 } }] });
	const setUp = () => {
		const files = { mtime: null as number | null, text: '', timers: new Set<() => void>() };
		let release: (() => void) | null = null;
		let held = false;
		const changed = vi.fn();
		const watch = new CoreWatch(
			{
				stat: async () => (files.mtime === null ? null : { mtime: files.mtime }),
				read: async () => {
					const text = files.text;
					if (held) await new Promise<void>((done) => (release = done));
					return text;
				},
				every: (tick) => {
					files.timers.add(tick);
					return () => void files.timers.delete(tick);
				},
			},
			changed,
		);
		const settle = () => new Promise((done) => setTimeout(done));
		const tick = async () => {
			for (const each of files.timers) each();
			await settle();
		};
		return {
			files,
			watch,
			changed,
			settle,
			tick,
			hold: () => (held = true),
			release: () => {
				held = false;
				release?.();
			},
		};
	};
	const queries = (watch: CoreWatch) => watch.groups.map((g) => g.query);

	it('follows the file only while wanted, on, off and on again', async () => {
		const { files, watch, changed, settle, tick } = setUp();
		files.mtime = 1;
		files.text = json('path:a');
		watch.want(true);
		watch.want(true);
		await settle();
		expect([files.timers.size, queries(watch)]).toEqual([1, ['path:a']]);
		await tick();
		expect(changed).toHaveBeenCalledTimes(1);
		watch.want(false);
		expect([files.timers.size, queries(watch), watch.watching]).toEqual([0, [], false]);
		watch.want(true);
		await settle();
		expect([files.timers.size, queries(watch)]).toEqual([1, ['path:a']]);
	});

	it('drops a read still in flight when stopped, even if started again', async () => {
		const { files, watch, changed, settle, hold, release } = setUp();
		files.mtime = 1;
		files.text = json('path:old');
		hold();
		watch.want(true);
		await settle();
		watch.want(false);
		release();
		await settle();
		expect([changed.mock.calls.length, queries(watch)]).toEqual([0, []]);
	});

	it('picks up a file that appears, and forgets one that goes', async () => {
		const { files, watch, settle, tick } = setUp();
		watch.want(true);
		await settle();
		expect(queries(watch)).toEqual([]);
		files.mtime = 2;
		files.text = json('path:b');
		await tick();
		expect(queries(watch)).toEqual(['path:b']);
		files.mtime = null;
		await tick();
		expect(queries(watch)).toEqual([]);
	});
});

describe('coreGroups', () => {
	const json = (colorGroups: unknown) => JSON.stringify({ colorGroups });
	const red = { a: 0.5, rgb: 0xff0000 };

	it('reads the groups, marking those it cannot evaluate', () => {
		const found = coreGroups(
			json([
				{ query: 'path:Projects', color: red },
				{ query: 'zebra', color: red },
			]),
		);
		expect(found.map((g) => [g.query, g.rgb, g.match === null])).toEqual([
			['path:Projects', 0xff0000, false],
			['zebra', 0xff0000, true],
		]);
		expect(rgbColour(0x1080ff)).toBe('rgb(16, 128, 255)');
	});

	it('is empty for a file it cannot read', () => {
		for (const text of ['', '{', 'null', '{}', json('x'), json([null, { query: 1 }])]) {
			expect(coreGroups(text)).toEqual([]);
		}
		expect(coreGroups(json([{ query: 'path:a', color: {} }]))).toEqual([]);
	});
});

describe('colouring', () => {
	const notes = new Map([alpha, home, yet].map((each) => [each.path, each]));
	const nodes = [
		{ key: alpha.path, kind: 'entry', known: true },
		{ key: home.path, kind: 'entry', known: true },
		{ key: yet.path, kind: 'neighbour', known: true },
		{ key: 'unresolved:path', kind: 'unresolved', known: true },
	];
	const base = baseGroups([group('project', alpha.path), group(null, home.path)]);
	const get = (key: string) => notes.get(key) ?? null;
	const core = coreGroups(
		JSON.stringify({
			colorGroups: [
				{ query: 'zebra', color: { rgb: 1 } },
				{ query: 'path:Projects', color: { rgb: 2 } },
				{ query: 'file:a OR file:yet OR path:unresolved', color: { rgb: 3 } },
			],
		}),
	);

	it('colours by the base’s groups, leaving the rest as they were', () => {
		const { tints, legend } = colouring(nodes, base, [], get);
		expect([...tints]).toEqual([[alpha.path, { palette: PALETTE[0] }]]);
		expect(legend.map((row) => [row.name, row.members])).toEqual([
			['project', [alpha.path]],
			['No value', [home.path]],
		]);
	});

	it('puts the first matching core group before the base’s, never on a missing note', () => {
		const { tints, legend } = colouring(nodes, base, core, get);
		expect([...tints]).toEqual([
			[alpha.path, { rgb: 2 }],
			[yet.path, { rgb: 3 }],
		]);
		expect(legend.map((row) => [row.name, row.supported, row.members.length])).toEqual([
			['zebra', false, 0],
			['path:Projects', true, 1],
			['file:a OR file:yet OR path:unresolved', true, 1],
			['project', true, 0],
			['No value', true, 1],
		]);
	});

	it('falls back to the base’s colour where core matches nothing', () => {
		const none = coreGroups('{"colorGroups":[{"query":"path:none","color":{"rgb":9}}]}');
		expect(colouring(nodes, base, none, get).tints.get(alpha.path)).toEqual({
			palette: PALETTE[0],
		});
	});

	it('never asks about a note the graph does not hold, such as an excluded one', () => {
		const asked: string[] = [];
		const hidden = nodes.map((each) => ({ ...each, known: each.key !== alpha.path }));
		const { tints, legend } = colouring(hidden, base, core, (key) => {
			asked.push(key);
			return get(key);
		});
		expect(asked).not.toContain(alpha.path);
		// The base's own grouping shows it already.
		expect(tints.get(alpha.path)).toEqual({ palette: PALETTE[0] });
		expect(legend.find((row) => row.name === 'path:Projects')?.members).toEqual([]);
	});

	it('has an empty legend with no groups', () => {
		expect(colouring(nodes, [], [], get).legend).toEqual([]);
	});
});
