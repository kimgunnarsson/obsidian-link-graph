import { App, normalizePath, Notice, PluginSettingTab, Setting } from 'obsidian';
import type LinkGraphPlugin from './main';
import {
	DEFAULT_SETTINGS,
	lines,
	MAX_WAIT_MS,
	Settings,
	validOutputPath,
} from './options';

type KeysOfType<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];

export class LinkGraphSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: LinkGraphPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const el = this.containerEl;
		const { store } = this.plugin;
		el.empty();

		new Setting(el).setName('Output').setHeading();
		const pathDesc =
			'A .json path in the vault. Other formats use the same name. Missing folders are created.';
		const path = new Setting(el).setName('Output file path').setDesc(pathDesc);
		path.addText((t) =>
			t
				.setPlaceholder(DEFAULT_SETTINGS.outputPath)
				.setValue(store.draft.outputPath)
				.onChange((value) => {
					const valid = validOutputPath(
						value || DEFAULT_SETTINGS.outputPath,
						normalizePath,
					);
					path.setDesc(valid ? pathDesc : 'Not saved: use a visible path ending in .json.');
					// Never apply a path passed through on the way to an invalid one.
					if (valid) store.edit('outputPath', valid);
					else store.discard('outputPath');
				}),
		);
		this.toggle('Pretty print', '', 'pretty');

		new Setting(el).setName('Output formats').setHeading();
		this.format('JSON', 'For graphology. Uses the output file path.', 'formatJson');
		this.format('CSV', 'Two files, for nodes and edges.', 'formatCsv');
		this.format('GraphML', '', 'formatGraphml');
		this.format('GEXF', 'For Gephi.', 'formatGexf');

		new Setting(el).setName('Scope').setHeading();
		el.createEl('p', {
			text:
				'Excluding a note removes its node, every link into or out of it, and the ' +
				'unresolved links inside it. If you only exclude, new folders are included ' +
				'automatically. An include list keeps them out.',
		});
		this.list('Include folders', 'One per line. Empty means the whole vault.', 'include');
		this.list(
			'Exclude',
			'One path or pattern per line. * matches within a folder, ** across folders. Wins over include.',
			'exclude',
		);

		new Setting(el).setName('Edges').setHeading();
		this.toggle('Links in properties', '', 'propertyLinks');
		this.list('Properties to use', 'One per line. Empty means all.', 'linkProperties');
		this.toggle('Links in body text', '', 'bodyLinks');
		this.toggle('Embeds as edges', 'Uses the rel "embed".', 'embeds');
		this.toggle('Unresolved links as nodes', '', 'unresolved');
		this.toggle('Keep heading or block', 'Stores it on the edge.', 'keepSubpath');

		new Setting(el).setName('Nodes').setHeading();
		this.text('Label property', 'First value. Falls back to the file name.', 'labelProperty');
		this.text('Type property', 'Leave empty for none.', 'typeProperty');
		new Setting(el)
			.setName('Properties to copy onto nodes')
			.setDesc('Copying increases the file size and what readers of the file can see.')
			.addDropdown((d) =>
				d
					.addOptions({ none: 'None', named: 'Named list', all: 'All' })
					.setValue(store.draft.copyProps)
					.onChange((value) => store.edit('copyProps', value as Settings['copyProps'])),
			);
		this.list('Named properties', 'One per line. Used with "Named list".', 'copyPropNames');
		this.toggle('Attachments as nodes', '', 'attachments');

		new Setting(el).setName('Behaviour').setHeading();
		new Setting(el).setName('Wait after a change').setDesc('Milliseconds.').addText((t) =>
			t.setValue(String(store.draft.waitMs)).onChange((value) => {
				const ms = Number(value);
				if (!value.trim() || !Number.isFinite(ms) || ms < 0) store.discard('waitMs');
				else store.edit('waitMs', Math.min(ms, MAX_WAIT_MS));
			}),
		);
		new Setting(el)
			.setName('Write on this device')
			.setDesc('Stored on this device only, so sync does not copy it.')
			.addToggle((t) =>
				t.setValue(this.plugin.writesHere()).onChange((value) => {
					this.plugin.setWritesHere(value);
				}),
			);

		const skill = el.createEl('p', { text: 'Coding agents can query the export: ' });
		skill.createEl('a', {
			text: 'install the agent skill',
			href: 'https://github.com/kimgunnarsson/obsidian-link-graph#agent-skill',
		});
	}

	// Edits apply on close, so a half-typed exclusion never reaches the file.
	hide(): void {
		void this.plugin.settingsClosed();
		super.hide();
	}

	private toggle(name: string, desc: string, key: KeysOfType<boolean>) {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addToggle((t) =>
				t
					.setValue(this.plugin.store.draft[key])
					.onChange((value) => this.plugin.store.edit(key, value)),
			);
	}

	private format(
		name: string,
		desc: string,
		key: 'formatJson' | 'formatCsv' | 'formatGraphml' | 'formatGexf',
	) {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addToggle((t) =>
				t.setValue(this.plugin.store.draft[key]).onChange((value) => {
					this.plugin.store.edit(key, value);
					const { formatJson, formatCsv, formatGraphml, formatGexf } =
						this.plugin.store.draft;
					if (formatJson || formatCsv || formatGraphml || formatGexf) return;
					new Notice('At least one output format must stay on');
					t.setValue(true);
				}),
			);
	}

	private text(name: string, desc: string, key: 'labelProperty' | 'typeProperty') {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addText((t) =>
				t
					.setValue(this.plugin.store.draft[key])
					.onChange((value) => this.plugin.store.edit(key, value.trim())),
			);
	}

	private list(name: string, desc: string, key: KeysOfType<string[]>) {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addTextArea((t) =>
				t
					.setValue(this.plugin.store.draft[key].join('\n'))
					.onChange((value) => this.plugin.store.edit(key, lines(value))),
			);
	}
}
