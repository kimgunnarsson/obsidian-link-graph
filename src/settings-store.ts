import type { Settings } from './options';

/**
 * Holds the settings builds may use, apart from edits still being typed in the
 * settings tab.
 */
export class SettingsStore {
	private changes: Partial<Settings> = {};

	constructor(private saved: Settings) {}

	/** What builds read. Replaced on change, never mutated. */
	get committed(): Settings {
		return this.saved;
	}

	/** What the settings tab shows. */
	get draft(): Settings {
		return { ...this.saved, ...this.changes };
	}

	edit<K extends keyof Settings>(key: K, value: Settings[K]): void {
		this.changes[key] = value;
	}

	discard(key: keyof Settings): void {
		delete this.changes[key];
	}

	/** Applies the edits. Returns whether anything changed. */
	commit(): boolean {
		const next = this.draft;
		this.changes = {};
		if (JSON.stringify(next) === JSON.stringify(this.saved)) return false;
		this.saved = next;
		return true;
	}

	/** Takes settings changed elsewhere. Pending edits stay on top. */
	replace(settings: Settings): void {
		this.saved = settings;
	}
}
