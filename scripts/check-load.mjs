// The built plugin must load on apps without WebGL2, so that export and queries work.
// Usage: node scripts/check-load.mjs [main.js]
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2] ?? 'main.js';
// Stands in for every export of `obsidian`, except what an old app would not have.
const obsidian = new Proxy(
	{},
	{
		get: (_, name) =>
			name === 'BasesView' || name === '__esModule' ? undefined : class {},
		getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }),
	},
);
const module = { exports: {} };
const context = vm.createContext({
	module,
	exports: module.exports,
	require: (name) => {
		if (name === 'obsidian') return obsidian;
		throw new Error(`main.js requires ${name}`);
	},
});
vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
if (typeof module.exports.default !== 'function') throw new Error('No plugin class exported');
console.log(`${file} loads without WebGL2RenderingContext`);
