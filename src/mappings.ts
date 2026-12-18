import { hasDotSegment, iriCharacters, RDF_TYPE, RDFS } from './iri';

/** Lines read once, with every term in full, so that both writers get the same IRI. */
export interface Mappings {
	prefixes: Map<string, string>;
	rel: Map<string, string>;
	type: Map<string, string>;
	/** One for each line that was left out. */
	errors: string[];
}

// The JSON-LD context's own terms, which an IRI of the same scheme would be read by.
const CONTEXT_TERMS = ['rel', 'prop', 'type', 'label', 'xsd'];
// And URI schemes a prefix of the same name would take over.
const RESERVED = new Set([...CONTEXT_TERMS, 'http', 'https', 'urn', 'tag', 'obsidian', 'file', 'mailto']);
const NAMESPACES = ['rel#', 'type#', 'prop#', 'unresolved#'];

const absolute = (text: string) =>
	/^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|urn:|tag:|mailto:)./.test(text);
const scheme = (text: string) => text.slice(0, text.indexOf(':'));
const unbracketed = (text: string) => text.replace(/^<(.*)>$/, '$1');

function checkIri(iri: string): void {
	const valid = iriCharacters(iri) && iri.indexOf('#') === iri.lastIndexOf('#');
	if (!valid) throw new Error('the IRI has a character an IRI cannot hold');
	if (hasDotSegment(iri)) throw new Error('the IRI cannot have . or .. as a folder');
}

/** An absolute IRI, checked as one that no prefix or term of ours would be read into. */
function checkAbsolute(iri: string, prefixes: Map<string, string>): void {
	const head = scheme(iri);
	if (prefixes.has(head)) {
		throw new Error(`ambiguous: "${head}" is both a declared prefix and the IRI's scheme`);
	}
	if (CONTEXT_TERMS.includes(head)) throw new Error(`"${head}:" is reserved`);
	checkIri(iri);
}

/** The full IRI of `prefix:name` or of an IRI written out. */
function expand(written: string, prefixes: Map<string, string>): string {
	const [, head, rest] = /^([^:]*):(.*)$/.exec(written) ?? [];
	if (head === undefined || !rest) throw new Error('expected an IRI or prefix:name');
	const namespace = prefixes.get(head);
	// `ex://a` with a prefix `ex` could mean either, so it is neither.
	if (namespace === undefined || rest.startsWith('//')) {
		if (!absolute(written)) throw new Error(`unknown prefix "${head}"`);
		checkAbsolute(written, prefixes);
		return written;
	}
	checkIri(namespace + rest);
	return namespace + rest;
}

/** Reads lines of `prefix p = IRI`, `rel:name = term` and `type:value = term`. */
export function parseMappings(lines: readonly string[], base: string): Mappings {
	const found: Mappings = { prefixes: new Map(), rel: new Map(), type: new Map(), errors: [] };
	const read = (line: string, take: () => void) => {
		try {
			take();
		} catch (error) {
			found.errors.push(`${line}: ${(error as Error).message}`);
		}
	};
	const isPrefix = (line: string) => /^prefix\s/.test(line);

	// Prefixes first, so they may be declared anywhere.
	const declared: { line: string; name: string; iri: string }[] = [];
	for (const line of lines.filter(isPrefix)) {
		read(line, () => {
			const [, name, given] = /^prefix\s+([^\s=]+)\s*=\s*(\S+)$/.exec(line) ?? [];
			if (name === undefined) throw new Error('expected prefix name = IRI');
			if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) throw new Error('not a prefix name');
			if (RESERVED.has(name)) throw new Error(`the prefix "${name}" is reserved`);
			if (declared.some((d) => d.name === name)) throw new Error('declared twice');
			declared.push({ line, name, iri: unbracketed(given!) });
		});
	}
	// Against every name declared, so that the order of the lines does not matter.
	const names = new Map(declared.map((d) => [d.name, d.iri]));
	for (const { line, name, iri } of declared) {
		read(line, () => {
			if (!absolute(iri)) throw new Error('not an absolute IRI');
			checkAbsolute(iri, names);
			found.prefixes.set(name, iri);
		});
	}

	for (const line of lines.filter((l) => !isPrefix(l))) {
		read(line, () => {
			const [, kind, name, given] = /^(rel|type):\s*(.+?)\s*=\s*(\S+)$/.exec(line) ?? [];
			if (kind === undefined) throw new Error('expected rel:name = IRI or type:value = IRI');
			const into = found[kind as 'rel' | 'type'];
			const key = name!.normalize('NFC');
			if (into.has(key)) throw new Error('mapped twice');
			const iri = expand(unbracketed(given!), found.prefixes);
			// A term key ending in `:` is not read as an IRI.
			if (iri.endsWith(':')) throw new Error('the IRI cannot end with :');
			if ([RDF_TYPE, `${RDFS}label`, `${RDFS}comment`].includes(iri)) {
				throw new Error('rdf:type, rdfs:label and rdfs:comment cannot be mapped to');
			}
			if (NAMESPACES.some((n) => iri.startsWith(base + n))) {
				throw new Error('the export’s own rel#, type#, prop# and unresolved# cannot be mapped to');
			}
			into.set(key, iri);
		});
	}
	return found;
}
