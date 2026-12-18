import type { TFile, Vault } from 'obsidian';
import { FileKind, JSON_KIND, OutputFile } from './formats';

export type WriteResult = 'written' | 'unchanged';

async function createParents(vault: Vault, path: string): Promise<void> {
	const parts = path.split('/').slice(0, -1);
	for (let i = 1; i <= parts.length; i++) {
		const folder = parts.slice(0, i).join('/');
		if (!vault.getFolderByPath(folder)) await vault.createFolder(folder);
	}
}

export class ExportWriter {
	/** What each file held when last seen, so it need not be read every time. */
	private seen = new Map<string, { mtime: number; size: number; content: string }>();

	constructor(private vault: Vault) {}

	/** Writes each file. One that fails does not stop the others. */
	async writeAll(files: OutputFile[]): Promise<WriteResult> {
		let result: WriteResult = 'unchanged';
		const failures: string[] = [];
		for (const { path, kind, content } of files) {
			try {
				if ((await this.write(path, content(), kind)) === 'written') result = 'written';
			} catch (error) {
				failures.push(error instanceof Error ? error.message : String(error));
			}
		}
		if (failures.length > 0) throw new Error(failures.join('; '));
		return result;
	}

	/**
	 * Writes the export unless the file already holds the same content.
	 * Throws rather than replace a file this plugin did not write.
	 */
	async write(path: string, content: string, kind: FileKind = JSON_KIND): Promise<WriteResult> {
		const file: TFile | null = this.vault.getFileByPath(path);
		const next = kind.comparable(content);
		if (!file) {
			await createParents(this.vault, path);
			this.remember(await this.vault.create(path, content), next);
			return 'written';
		}

		let current: string;
		const last = this.seen.get(path);
		if (last && last.mtime === file.stat.mtime && last.size === file.stat.size) {
			current = last.content;
		} else {
			const found = await this.vault.read(file);
			// A blank file has nothing to lose.
			if (found.trim() && !kind.isOwn(found.replace(/^\uFEFF/, ''))) {
				throw new Error(`${path} was not written by Link Graph, so it was left alone`);
			}
			current = kind.comparable(found);
		}
		if (current === next) {
			this.remember(file, current);
			return 'unchanged';
		}
		await this.vault.process(file, () => content);
		this.remember(file, next);
		return 'written';
	}

	private remember(file: TFile, content: string): void {
		const { mtime, size } = file.stat;
		this.seen.set(file.path, { mtime, size, content });
	}
}
