import { MultiDirectedGraph } from 'graphology';
import type { BuildOptions } from './options';
import { createScope } from './scope';
import { cyrb53 } from './serialise';

export interface FileRef {
	path: string;
	basename: string;
	extension: string;
}

export interface LinkRef {
	link: string;
	original?: string;
}

export interface NoteCache {
	links?: LinkRef[];
	embeds?: LinkRef[];
	frontmatterLinks?: (LinkRef & { key: string })[];
	frontmatter?: Record<string, unknown>;
}

/** What build() needs from Obsidian, so it can run without the app. */
export interface CacheSource<F extends FileRef = FileRef> {
	/** Every file in the vault, notes and attachments. */
	files: F[];
	getCache(file: F): NoteCache | null;
	resolve(linkpath: string, sourcePath: string): FileRef | null;
	parseLink(link: string): { path: string; subpath: string };
}

interface PendingEdge {
	source: string;
	target: string;
	rel: string;
	count: number;
	subpaths: Set<string>;
}

const isNote = (file: FileRef) => file.extension === 'md';

/** `related.0` and `related` both name the property `related`. */
export function relFromKey(key: string): string {
	return key.replace(/(\.\d+)+$/, '');
}

/** One node per missing note, however the link to it is spelled. */
export function missingKey(linkpath: string): string {
	return `unresolved:${linkpath.replace(/\.md$/i, '').normalize('NFC').toLowerCase()}`;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `[[a]]` written without quotes, which YAML reads as `[["a"]]`. */
function unquotedLink(value: unknown): string | null {
	if (!Array.isArray(value) || value.length !== 1) return null;
	const inner: unknown = value[0];
	if (!Array.isArray(inner) || !inner.every((v) => typeof v === 'string')) return null;
	// A comma inside the link splits it into several strings.
	return inner.join(', ').split('|')[0]!;
}

/** Returns the value without anything that mentions a hidden link, or undefined. */
function scrub(
	value: unknown,
	hidden: string[],
	isHidden: (linktext: string) => boolean,
): unknown {
	const linktext = unquotedLink(value);
	if (linktext !== null && isHidden(linktext)) return undefined;
	if (typeof value === 'string') {
		return hidden.some((h) => value.includes(h)) ? undefined : value;
	}
	if (Array.isArray(value)) {
		return value.map((v) => scrub(v, hidden, isHidden)).filter((v) => v !== undefined);
	}
	if (value !== null && typeof value === 'object') {
		return Object.fromEntries(
			Object.entries(value)
				.map(([k, v]) => [k, scrub(v, hidden, isHidden)] as const)
				.filter(([, v]) => v !== undefined),
		);
	}
	return value;
}

function firstText(value: unknown): string | null {
	const first: unknown = Array.isArray(value)
		? value.find((v) => v !== null && v !== undefined && v !== '')
		: value;
	if (typeof first === 'string') return first.trim() || null;
	if (typeof first === 'number' || typeof first === 'boolean') return String(first);
	return null;
}

export function build<F extends FileRef>(
	source: CacheSource<F>,
	options: BuildOptions,
): MultiDirectedGraph {
	const scope = createScope(options);
	const graph = new MultiDirectedGraph({ allowSelfLoops: true });
	const edges = new Map<string, PendingEdge>();
	const wanted = new Set(options.linkProperties);

	const inGraph = (file: FileRef) =>
		(isNote(file) || options.attachments) && scope.contains(file.path);

	const files = source.files.filter(inGraph).sort((a, b) => compare(a.path, b.path));

	const caches = new Map<F, NoteCache>();
	const excludesPath = (path: string) =>
		scope.excludes(path) || scope.excludes(`${path}.md`);

	for (const file of files) {
		if (!isNote(file)) {
			graph.addNode(file.path, {
				label: `${file.basename}.${file.extension}`,
				unresolved: false,
				attachment: true,
			});
			continue;
		}

		const cache = source.getCache(file);
		if (cache) caches.set(file, cache);
		const frontmatter = cache?.frontmatter ?? {};

		/** Whether a link from this note points at something left out. */
		const isHidden = (link: string) => {
			const { path } = source.parseLink(link);
			const dest = path ? source.resolve(path, file.path) : file;
			return dest ? !scope.contains(dest.path) : excludesPath(path);
		};
		const hidden = (cache?.frontmatterLinks ?? [])
			.filter((ref) => isHidden(ref.link))
			.map((ref) => ref.original ?? ref.link);
		const property = (name: string) =>
			name && Object.prototype.hasOwnProperty.call(frontmatter, name)
				? scrub(frontmatter[name], hidden, isHidden)
				: undefined;

		const attributes: Record<string, unknown> = {
			label: firstText(property(options.labelProperty)) ?? file.basename,
			unresolved: false,
		};
		const type = firstText(property(options.typeProperty));
		if (type !== null) attributes.type = type;
		if (options.copyProps !== 'none') {
			const names =
				options.copyProps === 'all'
					? Object.keys(frontmatter).filter((n) => n !== 'position')
					: options.copyPropNames;
			attributes.props = Object.fromEntries(
				names
					.map((n) => [n, property(n)] as const)
					.filter(([, v]) => v !== undefined),
			);
		}
		graph.addNode(file.path, attributes);
	}

	const addLink = (file: F, ref: LinkRef, rel: string) => {
		const { path, subpath } = source.parseLink(ref.link);
		// `[[#heading]]` points at the note it is written in.
		const dest = path ? source.resolve(path, file.path) : file;

		let target: string;
		if (dest) {
			if (!graph.hasNode(dest.path)) return;
			target = dest.path;
		} else {
			if (!options.unresolved) return;
			if (excludesPath(path)) return;
			const name = path.replace(/\.md$/i, '');
			target = missingKey(path);
			if (!graph.hasNode(target)) {
				graph.addNode(target, { label: name, unresolved: true });
			} else if (name < (graph.getNodeAttribute(target, 'label') as string)) {
				// The lowest spelling, so the label does not depend on who links first.
				graph.setNodeAttribute(target, 'label', name);
			}
		}

		const id = JSON.stringify([file.path, target, rel]);
		let edge = edges.get(id);
		if (!edge) {
			edge = { source: file.path, target, rel, count: 0, subpaths: new Set() };
			edges.set(id, edge);
		}
		edge.count++;
		if (options.keepSubpath && subpath) edge.subpaths.add(subpath);
	};

	// Map order follows the sorted files.
	for (const [file, cache] of caches) {
		if (options.propertyLinks) {
			for (const ref of cache.frontmatterLinks ?? []) {
				const rel = relFromKey(ref.key);
				if (wanted.size === 0 || wanted.has(rel)) addLink(file, ref, rel);
			}
		}
		if (options.bodyLinks) {
			for (const ref of cache.links ?? []) addLink(file, ref, 'body');
		}
		if (options.embeds) {
			for (const ref of cache.embeds ?? []) addLink(file, ref, 'embed');
		}
	}

	for (const id of [...edges.keys()].sort(compare)) {
		const { source: from, target, rel, count, subpaths } = edges.get(id)!;
		const base = cyrb53(`${from}|${target}|${rel}`);
		let key = base;
		for (let n = 1; graph.hasEdge(key); n++) key = `${base}-${n}`;
		const attributes: Record<string, unknown> = { rel, count };
		if (subpaths.size > 0) attributes.subpaths = [...subpaths].sort(compare);
		graph.addDirectedEdgeWithKey(key, from, target, attributes);
	}

	return graph;
}
