import type { MultiDirectedGraph } from 'graphology';

/** Never resolves (RFC 6761), and is hierarchical, so relative references work. */
export const DEFAULT_BASE_IRI = 'https://vault.invalid/';

export const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
export const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
export const XSD = 'http://www.w3.org/2001/XMLSchema#';
/** A triple every linked-data file holds, by which the JSON-LD one is known as ours. */
export const MARKER = 'generator: link-graph';

export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const wellFormed = (text: string) => text.replace(/\p{Surrogate}/gu, '\ufffd');

// RFC 3987 `ucschar`, without the private-use ranges.
const UCSCHAR =
	/[\u00a0-\ud7ff\uf900-\ufdcf\ufdf0-\uffef\u{10000}-\u{1fffd}\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}\u{40000}-\u{4fffd}\u{50000}-\u{5fffd}\u{60000}-\u{6fffd}\u{70000}-\u{7fffd}\u{80000}-\u{8fffd}\u{90000}-\u{9fffd}\u{a0000}-\u{afffd}\u{b0000}-\u{bfffd}\u{c0000}-\u{cfffd}\u{d0000}-\u{dfffd}\u{e1000}-\u{efffd}]/u;
// Spaces, punctuation and symbols are legal in places, but some parsers refuse them.
const WORD = /[\p{L}\p{M}\p{N}]/u;
// RFC 3987 §4.1 forbids these.
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** Whether a character beyond ASCII can stand in an IRI as it is. */
const plainUnicode = (c: string) => UCSCHAR.test(c) && WORD.test(c) && !BIDI.test(c);

const percent = (c: string) =>
	[...new TextEncoder().encode(c)]
		.map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)
		.join('');

/** One path segment, or the name of a link type, note type or property. */
export function segment(text: string): string {
	let out = '';
	for (const c of wellFormed(text).normalize('NFC')) {
		out += /[A-Za-z0-9\-._~]/.test(c) || plainUnicode(c) ? c : percent(c);
	}
	// Resolving a relative reference would remove these.
	return out === '.' || out === '..' ? out.replace(/\./g, '%2E') : out;
}

const segments = (path: string) => path.split('/').map(segment).join('/');

/** A note's or attachment's IRI is its path; a missing note's is under `unresolved#`. */
export function nodeIri(graph: MultiDirectedGraph, base: string, key: string): string {
	return graph.getNodeAttribute(key, 'unresolved')
		? `${base}unresolved#${segments(key.replace(/^unresolved:/, ''))}`
		: base + segments(key);
}

/**
 * Whether every character may appear in an IRI, delimiters and escapes included.
 * Brackets may only hold an IPv6 host, which is not supported.
 */
export function iriCharacters(text: string): boolean {
	const rest = text.replace(/%[0-9A-Fa-f]{2}/g, '');
	return [...rest].every(
		(c) => /[A-Za-z0-9\-._~:/?#@!$&'()*+,;=]/.test(c) || plainUnicode(c),
	);
}

/** Resolving a relative reference would rewrite these. */
export const hasDotSegment = (iri: string) => /\/\.\.?(?=[/?#]|$)/.test(iri);

/** Why `text` cannot be the base of every IRI, or null if it can. */
export function baseIriError(text: string): string | null {
	// `URL` reads `https:///x` and `https:x` as having a host, so look for it first.
	if (!/^https?:\/\/[^/?#]/i.test(text)) return 'it must start with http:// or https:// and a host';
	// Even when empty, which `URL` does not report.
	if (/[?#]/.test(text)) return 'it cannot have a query or a fragment';
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return 'it is not a valid address';
	}
	if (url.username || url.password || /^[^:]+:\/\/[^/]*@/.test(text)) {
		return 'it cannot hold a user name or password';
	}
	if (!text.endsWith('/')) return 'it must end with /';
	if (hasDotSegment(text)) return 'it cannot have . or .. as a folder';
	if (!iriCharacters(text) || text !== text.normalize('NFC')) {
		return 'it has a character an IRI cannot hold';
	}
	return null;
}

export const validBaseIri = (text: string) => baseIriError(text) === null;
