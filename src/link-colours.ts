/** Colouring links by type. See the "Colour links by type" view option. */
import { PALETTE, PaletteName } from './groups';
import { cyrb53 } from './serialise';

/** Links written in the text, which keep the usual line colour. */
const TEXT_RELS: ReadonlySet<string> = new Set(['body', 'embed']);

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * A colour for each property link type: the one its name hashes to, or the next
 * free one, so that a new type rarely moves another. Past eight they are shared.
 * Hand it every type in the vault, so that one keeps its colour whatever is
 * filtered out.
 */
export function relTones(all: Iterable<string>): Map<string, PaletteName> {
	const rels = [...new Set(all)].filter((rel) => !TEXT_RELS.has(rel)).sort(compare);
	const taken = new Set<number>();
	return new Map(
		rels.map((rel) => {
			if (taken.size === PALETTE.length) taken.clear();
			let slot = parseInt(cyrb53(rel).slice(-6), 16) % PALETTE.length;
			while (taken.has(slot)) slot = (slot + 1) % PALETTE.length;
			taken.add(slot);
			return [rel, PALETTE[slot]!];
		}),
	);
}

/** The type a line is coloured and listed by: its first property type, if any. */
export function colouringRel(
	rels: readonly string[],
	tones: ReadonlyMap<string, PaletteName>,
): string | undefined {
	let first: string | undefined;
	for (const rel of rels) {
		if (tones.has(rel) && (first === undefined || compare(rel, first) < 0)) first = rel;
	}
	return first;
}

export function edgeTone(
	rels: readonly string[],
	tones: ReadonlyMap<string, PaletteName>,
): PaletteName | undefined {
	const rel = colouringRel(rels, tones);
	return rel === undefined ? undefined : tones.get(rel);
}

export interface Link {
	key: string;
	source: string;
	target: string;
	rels: readonly string[];
}

export interface LinkRow {
	name: string;
	/** Null for the usual line colour. */
	tone: PaletteName | null;
	edges: string[];
	/** The notes at their ends. */
	nodes: string[];
}

/**
 * The legend's link types: each link under the one that gives its colour, and
 * those in the usual colour last.
 */
export function linkRows(
	links: readonly Link[],
	tones: ReadonlyMap<string, PaletteName>,
): LinkRow[] {
	const byRel = new Map<string | undefined, Link[]>();
	for (const link of links) {
		const rel = colouringRel(link.rels, tones);
		const of = byRel.get(rel);
		if (of) of.push(link);
		else byRel.set(rel, [link]);
	}
	const row = (name: string, tone: PaletteName | null, of: readonly Link[]): LinkRow => ({
		name,
		tone,
		edges: of.map((link) => link.key),
		nodes: [...new Set(of.flatMap((link) => [link.source, link.target]))],
	});
	const plain = byRel.get(undefined);
	byRel.delete(undefined);
	const rows = [...byRel.keys()]
		.sort((a, b) => compare(a!, b!))
		.map((rel) => row(rel!, tones.get(rel!)!, byRel.get(rel)!));
	return plain ? [...rows, row('Text links', null, plain)] : rows;
}
