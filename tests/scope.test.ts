import { describe, expect, it } from 'vitest';
import { createScope } from '../src/scope';

const scope = (include: string[], exclude: string[]) => createScope({ include, exclude });

describe('scope', () => {
	it('takes the whole vault by default', () => {
		expect(scope([], []).contains('a/b/c.md')).toBe(true);
	});

	it('limits to include folders, without matching name prefixes', () => {
		const s = scope(['work/'], []);
		expect(s.contains('work/deep/a.md')).toBe(true);
		expect(s.contains('workshop/a.md')).toBe(false);
		expect(s.contains('a.md')).toBe(false);
	});

	it('lets exclusion win over inclusion', () => {
		const s = scope(['work'], ['work/private']);
		expect(s.contains('work/a.md')).toBe(true);
		expect(s.contains('work/private/a.md')).toBe(false);
	});

	it('excludes a single note, with or without .md', () => {
		expect(scope([], ['a/secret.md']).contains('a/secret.md')).toBe(false);
		expect(scope([], ['a/secret']).contains('a/secret.md')).toBe(false);
	});

	it('ignores case and Unicode form', () => {
		expect(scope([], ['private']).contains('Private/a.md')).toBe(false);
		expect(scope([], ['caf\u00e9']).contains('cafe\u0301/a.md')).toBe(false);
	});

	it('supports * and **', () => {
		const s = scope([], ['*.excalidraw.md', '**/drafts', 'log/2026-??.md']);
		expect(s.contains('x.excalidraw.md')).toBe(false);
		expect(s.contains('sub/x.excalidraw.md')).toBe(true);
		expect(s.contains('drafts/a.md')).toBe(false);
		expect(s.contains('x/y/drafts/a.md')).toBe(false);
		expect(s.contains('log/2026-01.md')).toBe(false);
		expect(s.contains('log/2026-001.md')).toBe(true);
	});

	it('treats regex characters literally and skips blank entries', () => {
		const s = scope(['  '], ['a (1)', '']);
		expect(s.contains('a (1)/x.md')).toBe(false);
		expect(s.contains('a 1/x.md')).toBe(true);
	});
});
