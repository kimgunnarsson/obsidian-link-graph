export interface ScopeRules {
	/** Folders or patterns to include. Empty means the whole vault. */
	include: string[];
	/** Paths or patterns to leave out. Wins over include. */
	exclude: string[];
}

export interface Scope {
	contains(path: string): boolean;
	excludes(path: string): boolean;
}

// Exclusion protects private notes, so match regardless of case and Unicode form.
const fold = (s: string) => s.normalize('NFC').toLowerCase();

function compile(entry: string): ((path: string) => boolean) | null {
	const pattern = fold(entry.trim().replace(/\\/g, '/')).replace(/^\/+|\/+$/g, '');
	if (!pattern) return null;

	if (!/[*?]/.test(pattern)) {
		return (path) =>
			path === pattern || path === `${pattern}.md` || path.startsWith(`${pattern}/`);
	}

	const source = pattern
		.split(/(\*\*\/|\*\*|\*|\?)/)
		.map((part) => {
			if (part === '**/') return '(?:.*/)?';
			if (part === '**') return '.*';
			if (part === '*') return '[^/]*';
			if (part === '?') return '[^/]';
			return part.replace(/[.+^${}()|[\]\\]/g, '\\$&');
		})
		.join('');
	// A match on a folder covers everything inside it.
	const regex = new RegExp(`^${source}(?:/.*)?$`);
	return (path) => regex.test(path);
}

export function createScope(rules: ScopeRules): Scope {
	const compileAll = (entries: string[]) =>
		entries.map(compile).filter((m): m is (path: string) => boolean => m !== null);
	const include = compileAll(rules.include);
	const exclude = compileAll(rules.exclude);

	const excludes = (path: string) => {
		const folded = fold(path);
		return exclude.some((match) => match(folded));
	};

	return {
		excludes,
		contains(path) {
			if (excludes(path)) return false;
			const folded = fold(path);
			return include.length === 0 || include.some((match) => match(folded));
		},
	};
}
