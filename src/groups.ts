/**
 * Node colouring by group: the base's own groups and, on request, the core
 * graph's colour groups. See docs/API-NOTES.md, "Groups".
 */

/** Theme colours for the base's groups, given in group order and then again. */
/** Hues alternate so that neighbouring groups stay apart for colour-blind readers. */
export const PALETTE = [
	'blue',
	'orange',
	'cyan',
	'pink',
	'yellow',
	'green',
	'red',
	'purple',
] as const;
export type PaletteName = (typeof PALETTE)[number];

export type Tint = { palette: PaletteName } | { rgb: number };

export const rgbColour = (rgb: number) =>
	`rgb(${(rgb >> 16) & 255}, ${(rgb >> 8) & 255}, ${rgb & 255})`;

/** What a query can ask of a file. */
export interface Note {
	path: string;
	/** With its extension. */
	name: string;
	/** With or without the leading `#`. */
	tags: string[];
	frontmatter: Record<string, unknown>;
}

export type Matcher = (note: Note) => boolean;

type Token = '(' | ')' | '-' | 'OR' | { match: Matcher };

const has = (value: string, wanted: string) => value.toLowerCase().includes(wanted);

/** Longer queries are not evaluated, nor deeper nesting. */
const MAX_QUERY = 1000;
const MAX_DEPTH = 50;

/** Core reads these at the start of a value as operators of their own. */
const OPERATOR_START = /^[-<>=]/;

/**
 * One `path:`, `file:` or `tag:` term, or null for any other. `last` is whether
 * nothing follows it in the query.
 */
function operator(name: string, value: string, quoted: boolean, last: boolean): Matcher | null {
	let wanted = value.toLowerCase();
	if (wanted === '') return null;
	if (!quoted) {
		if (OPERATOR_START.test(wanted)) return null;
		// Core starts a regular expression at a leading slash, running to the next one
		// or to the end of the query. Only plain text reads the same either way.
		if (wanted.startsWith('/')) {
			const closed = wanted.length > 1 && wanted.endsWith('/');
			wanted = wanted.slice(1, closed ? -1 : undefined);
			if ((!closed && !last) || !/^[\p{L}\p{N}_-]+$/u.test(wanted)) return null;
		}
	} else if (/^\/.*\/$/.test(wanted)) return null;
	if (name === 'path') return (note) => has(note.path, wanted);
	if (name === 'file') return (note) => has(note.name, wanted);
	// Core takes only plain text after `tag:`.
	if (name !== 'tag' || quoted || value.startsWith('/')) return null;
	const tag = wanted.replace(/^#/, '');
	// The tag or one nested in it, whole segments only.
	return (note) =>
		note.tags.some((each) => {
			const own = each.toLowerCase().replace(/^#/, '');
			return own === tag || own.startsWith(`${tag}/`);
		});
}

const WORD = /[\p{L}\p{N}]/u;

/** Whether `wanted` is in `text` without cutting a word in two at either end. */
function hasWhole(text: string, wanted: string): boolean {
	const cuts = (inside: string, outside: string) => WORD.test(inside) && WORD.test(outside);
	for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
		const end = at + wanted.length;
		if (
			!cuts(wanted.charAt(0), text.charAt(at - 1)) &&
			!cuts(wanted.charAt(wanted.length - 1), text.charAt(end))
		) {
			return true;
		}
	}
	return false;
}

/** A quoted property name and what follows its colon. One with escapes is not read. */
const QUOTED_NAME = /^\s*"([^"\\]*)"\s*:([\s\S]*)$/;

/**
 * `[property:value]`, as core has it: a bare name is part of a property's name, a
 * quoted name all of it; a bare value is part of the property's value, a quoted value
 * whole words of it. All in any case. A list matches when any item does.
 */
function property(body: string): Matcher | null {
	const colon = body.indexOf(':');
	if (colon < 0) return null;
	const exact = QUOTED_NAME.exec(body);
	// Within quotes, spaces are part of the name.
	const name = (exact ? exact[1]! : body.slice(0, colon).trim()).toLowerCase();
	const raw = (exact ? exact[2]! : body.slice(colon + 1)).trim();
	// Core was not checked on these.
	// eslint-disable-next-line no-control-regex -- finding them is the point
	if (exact && (name.trim() === '' || /[[\]\u0000-\u001f\u007f-\u009f]/.test(name))) return null;
	const quoted = raw.length > 1 && raw.startsWith('"') && raw.endsWith('"');
	const value = (quoted ? raw.slice(1, -1) : raw).toLowerCase();
	if (name === '' || name.includes('"') || name.startsWith('/')) return null;
	// Core's word for an empty value, quoted or not, and regular expressions.
	if (value === 'null' || /^\/.*\/$/.test(value) || value.includes('"')) return null;
	if (!quoted) {
		// Words are matched one by one, and these start other operators.
		if (value === '' || value === 'or' || /[\s()[\]:]/.test(value)) return null;
		if (OPERATOR_START.test(value) || value.startsWith('/')) return null;
	}
	// `""` matches nothing in core.
	const holds = (text: string) =>
		value !== '' && (quoted ? hasWhole(text, value) : text.includes(value));
	return (note) =>
		Object.entries(note.frontmatter).some(([key, held]) => {
			if (exact ? key.toLowerCase() !== name : !has(key, name)) return false;
			const items: unknown[] = Array.isArray(held) ? held : [held];
			return items.some(
				(item) =>
					(typeof item === 'string' ||
						typeof item === 'number' ||
						typeof item === 'boolean') &&
					holds(String(item).toLowerCase()),
			);
		});
}

/** Null when the query holds anything outside the subset. */
function tokens(query: string): Token[] | null {
	const found: Token[] = [];
	const pattern =
		/\s+|([()])|(-)(?=[^\s)])|\[((?:"[^"]*"|[^\]"])*)\]|([a-z]+):(?:"([^"]*)"|([^\s()"]*))|(OR)(?=[\s()]|$)/y;
	while (pattern.lastIndex < query.length) {
		const part = pattern.exec(query);
		if (!part) return null;
		const [, paren, not, bracket, name, quoted, bare, or] = part;
		if (paren) found.push(paren as '(' | ')');
		else if (not) found.push('-');
		else if (or) found.push('OR');
		else if (bracket !== undefined || name !== undefined) {
			const match =
				bracket !== undefined
					? property(bracket)
					: operator(
							name!,
							quoted ?? bare!,
							quoted !== undefined,
							query.slice(pattern.lastIndex).trim() === '',
						);
			if (!match) return null;
			found.push({ match });
		}
	}
	return found;
}

/**
 * The files a core search query matches, or null when it cannot be told without
 * reading their content. OR binds loosest, then terms side by side, then `-`.
 */
export function parseQuery(query: string): Matcher | null {
	if (query.length > MAX_QUERY) return null;
	const list = tokens(query);
	if (!list || list.length === 0) return null;
	let at = 0;
	let depth = 0;

	const either = (): Matcher | null => {
		const options: Matcher[] = [];
		do {
			const option = all();
			if (!option) return null;
			options.push(option);
		} while (list[at] === 'OR' && ++at);
		return (note) => options.some((match) => match(note));
	};
	const all = (): Matcher | null => {
		const terms: Matcher[] = [];
		while (at < list.length && list[at] !== 'OR' && list[at] !== ')') {
			const term = one();
			if (!term) return null;
			terms.push(term);
		}
		return terms.length ? (note) => terms.every((match) => match(note)) : null;
	};
	const one = (): Matcher | null => {
		const token = list[at++];
		if (typeof token === 'object') return token.match;
		if ((token !== '-' && token !== '(') || depth === MAX_DEPTH) return null;
		depth++;
		let found: Matcher | null;
		if (token === '-') {
			const term = one();
			found = term && ((note) => !term(note));
		} else {
			const inner = either();
			found = list[at++] === ')' ? inner : null;
		}
		depth--;
		return found;
	};

	const whole = either();
	return at === list.length ? whole : null;
}

export interface CoreGroup {
	query: string;
	rgb: number;
	/** Null for a query outside the subset, whose group is skipped. */
	match: Matcher | null;
}

/** The colour groups in the text of `graph.json`; anything unreadable is none. */
export function coreGroups(json: string): CoreGroup[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		return [];
	}
	const list = (parsed as { colorGroups?: unknown } | null)?.colorGroups;
	if (!Array.isArray(list)) return [];
	return list.flatMap((entry: unknown) => {
		const { query, color } = (entry ?? {}) as { query?: unknown; color?: { rgb?: unknown } };
		const rgb = color?.rgb;
		if (typeof query !== 'string' || query.trim() === '' || typeof rgb !== 'number') return [];
		let match: Matcher | null = null;
		try {
			match = parseQuery(query);
		} catch (error) {
			// One bad group must not take the others with it.
			console.error('Graph view could not read a core colour group', error);
		}
		return [{ query, rgb, match }];
	});
}

/** One group of a base's result, as `groupedData` has it. */
export interface BasesGroup {
	key?: { toString(): string };
	hasKey(): boolean;
	entries: { file: { path: string } }[];
}

export interface BaseGroup {
	/** Null for the group of entries without a value. */
	name: string | null;
	palette: PaletteName | null;
	paths: string[];
}

/** The base's groups with their colours; none when it is not grouped. */
export function baseGroups(grouped: readonly BasesGroup[]): BaseGroup[] {
	// Ungrouped, Bases gives one group without a key.
	if (!grouped.some((group) => group.hasKey())) return [];
	let next = 0;
	return grouped.map((group) => {
		const keyed = group.hasKey();
		return {
			name: keyed ? String(group.key?.toString() ?? '') : null,
			palette: keyed ? PALETTE[next++ % PALETTE.length]! : null,
			paths: group.entries.map((entry) => entry.file.path),
		};
	});
}

export interface LegendRow {
	name: string;
	/** Null for the usual node colour. */
	tint: Tint | null;
	supported: boolean;
	/** The nodes shown in this group's colour. */
	members: string[];
}

export interface Colouring {
	tints: Map<string, Tint>;
	legend: LegendRow[];
}

/**
 * Colours the nodes. The first core group that matches wins over the base's
 * group. Missing notes are never coloured, and notes from outside the filter have
 * no base group. A node the graph does not hold, such as an excluded note, is never
 * asked about: its tags and properties must not show.
 */
export function colouring(
	nodes: { key: string; kind: string; known: boolean }[],
	base: BaseGroup[],
	core: CoreGroup[],
	note: (key: string) => Note | null,
): Colouring {
	const tints = new Map<string, Tint>();
	const coreRows = core.map(({ query, rgb, match }) => ({
		name: query,
		tint: { rgb },
		supported: match !== null,
		members: [] as string[],
	}));
	const baseRows = base.map(({ name, palette }) => ({
		name: name === null ? 'No value' : name === '' ? '(empty)' : name,
		tint: palette && { palette },
		supported: true,
		members: [] as string[],
	}));
	const groupOf = new Map(base.flatMap((group, i) => group.paths.map((path) => [path, i])));

	for (const { key, kind, known } of nodes) {
		if (kind === 'unresolved') continue;
		const facts = core.length && known ? note(key) : null;
		const first = facts ? core.findIndex(({ match }) => match?.(facts)) : -1;
		const own = groupOf.get(key);
		const row = first >= 0 ? coreRows[first] : own === undefined ? undefined : baseRows[own];
		if (!row) continue;
		row.members.push(key);
		if (row.tint) tints.set(key, row.tint);
	}
	return { tints, legend: [...coreRows, ...baseRows] };
}

export interface CoreFiles {
	stat(): Promise<{ mtime: number } | null>;
	read(): Promise<string>;
	/** Starts calling `tick` now and then; the result stops it. */
	every(tick: () => void): () => void;
}

/** Follows the colour groups in `graph.json` while wanted. It is only ever read. */
export class CoreWatch {
	groups: CoreGroup[] = [];
	private stop: (() => void) | null = null;
	private mtime: number | null = null;
	/** Tells a read begun before a stop from one of the current watch. */
	private run = 0;

	constructor(
		private files: CoreFiles,
		private changed: () => void,
	) {}

	get watching(): boolean {
		return this.stop !== null;
	}

	want(wanted: boolean): void {
		if (wanted && !this.stop) {
			this.stop = this.files.every(() => void this.check());
			void this.check();
		} else if (!wanted && this.stop) {
			this.stop();
			this.stop = this.mtime = null;
			this.groups = [];
			this.run++;
		}
	}

	private async check(): Promise<void> {
		const run = this.run;
		try {
			// A missing file has no groups.
			const mtime = (await this.files.stat())?.mtime ?? 0;
			if (run !== this.run || mtime === this.mtime) return;
			const text = mtime ? await this.files.read() : '';
			if (run !== this.run) return;
			this.mtime = mtime;
			this.groups = coreGroups(text);
			this.changed();
		} catch (error) {
			console.error('Graph view could not read the core graph settings', error);
		}
	}
}
