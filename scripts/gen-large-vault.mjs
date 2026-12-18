// Usage: node scripts/gen-large-vault.mjs <target dir> [count]
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [target, countArg = '5000'] = process.argv.slice(2);
const count = Number(countArg);
if (!target || !Number.isInteger(count) || count < 1) {
	console.error('Usage: node scripts/gen-large-vault.mjs <target dir> [count]');
	process.exit(1);
}
const root = resolve(target, 'generated');
mkdirSync(root, { recursive: true });
if (readdirSync(root).length > 0) {
	console.error(`${root} is not empty`);
	process.exit(1);
}

// Seeded, so every run makes the same vault.
let seed = 1;
const random = (n) => {
	seed = (seed * 48271) % 2147483647;
	return seed % n;
};
const name = (i) => `Note ${String(i).padStart(5, '0')}`;

for (let i = 0; i < count; i++) {
	const folder = join(root, `f${String(i % 50).padStart(2, '0')}`);
	mkdirSync(folder, { recursive: true });
	const links = Array.from({ length: 2 + random(8) }, () => `[[${name(random(count))}]]`);
	const text = `---
aliases: [Alias ${i}]
up: "[[${name(i % 50)}]]"
related:
  - "[[${name((i + 1) % count)}]]"
---

See ${links.join(', ')}.
${random(20) === 0 ? `[[Missing ${random(100)}]]\n` : ''}`;
	writeFileSync(join(folder, `${name(i)}.md`), text);
}
console.log(`Wrote ${count} notes to ${root}`);
