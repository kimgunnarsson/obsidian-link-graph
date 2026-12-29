import {
	normalizePath,
	Notice,
	parseLinktext,
	parseYaml,
	Plugin,
	TFile,
	WorkspaceLeaf,
} from 'obsidian';
import type { MultiDirectedGraph } from 'graphology';
import { API_EVENT, createApi, type LinkGraphApi } from './api';
import { showsViewType } from './base-file';
import { build } from './build';
import { cliCommands, registerCommands } from './cli';
import { setWritesHere, writesHere } from './device';
import { allOutputPaths, outputFiles } from './formats';
import { GraphCache } from './graph-cache';
import { coerceSettings, DEFAULT_SETTINGS } from './options';
import { Scheduler } from './scheduler';
import { registerView } from './register-view';
import { LinkGraphSettingTab } from './settings';
import { SettingsStore } from './settings-store';
import { createGraphViewClass, VIEW_TYPE } from './view';
import { ExportWriter, WriteResult } from './writer';

export default class LinkGraphPlugin extends Plugin {
	readonly store = new SettingsStore(DEFAULT_SETTINGS);
	private writer!: ExportWriter;
	private scheduler!: Scheduler;
	/** Set when something outside the settings values calls for a rebuild. */
	private rebuildOnClose = false;
	private graphs = new GraphCache(() => this.buildGraph());
	private views = new Set<{ destroy(): void }>();
	private apiListeners = new Set<() => void>();
	/** For other plugins. Null while this one is not running. */
	api: LinkGraphApi | null = null;

	async onload() {
		this.writer = new ExportWriter(this.app.vault);
		this.scheduler = new Scheduler({
			waitMs: () => this.store.committed.waitMs,
			outputPaths: () => allOutputPaths(this.store.committed.outputPath),
			writesHere: () => this.writesHere(),
			rebuild: () => this.rebuild(),
			invalidate: () => this.graphs.invalidate(),
			refreshViews: () => {
				if (this.views.size + this.apiListeners.size > 0) this.graphs.refresh();
			},
			notify: (message) => void new Notice(message),
			logError: (message, error) => console.error(message, error),
			setTimer: (callback, ms) => window.setTimeout(callback, ms),
			clearTimer: (id) => window.clearTimeout(id),
		});
		await this.loadSettings();
		this.addSettingTab(new LinkGraphSettingTab(this.app, this));

		this.addCommand({
			id: 'rebuild',
			name: 'Rebuild export file',
			callback: () => void this.scheduler.runManually(),
		});

		this.registerQueries();
		this.publishApi();
		const registered = this.registerGraphView();
		// Ready already means the plugin was enabled with the app running.
		const enabledLate = this.app.workspace.layoutReady;

		this.app.workspace.onLayoutReady(() => {
			// The plugin may have been unloaded while the app was starting.
			if (this.scheduler.stopped) return;
			const { metadataCache, vault } = this.app;
			const changed = (file: { path: string }) => this.scheduler.changed(file.path);
			this.registerEvent(metadataCache.on('changed', changed));
			this.registerEvent(metadataCache.on('deleted', changed));
			this.registerEvent(vault.on('rename', changed));
			// Attachments do not reach the metadata cache.
			this.registerEvent(vault.on('create', (file) => this.scheduler.created(file.path)));
			this.registerEvent(vault.on('delete', changed));
			this.registerEvent(metadataCache.on('resolved', () => this.scheduler.resolved()));
			this.scheduler.start();
			if (registered && enabledLate) void this.restoreGraphViews();
		});
	}

	onunload() {
		this.api = null;
		this.apiListeners.clear();
		this.app.workspace.trigger(API_EVENT);
		this.scheduler.stop();
		// Obsidian leaves open views loaded when a plugin is disabled.
		for (const view of [...this.views]) view.destroy();
	}

	async loadSettings() {
		this.store.replace(coerceSettings(await this.loadData(), normalizePath));
	}

	/** Sync changed data.json. */
	async onExternalSettingsChange() {
		await this.loadSettings();
		this.scheduler.markDirty();
	}

	/** Applies what was edited in the settings tab. */
	async settingsClosed() {
		const changed = this.store.commit();
		if (changed || this.rebuildOnClose) this.scheduler.markDirty();
		this.rebuildOnClose = false;
		if (changed) await this.saveData(this.store.committed);
	}

	writesHere(): boolean {
		return writesHere(this.app);
	}

	setWritesHere(value: boolean) {
		setWritesHere(this.app, value);
		this.rebuildOnClose = true;
	}

	private publishApi() {
		this.register(
			this.graphs.subscribe((event) => {
				if (event !== 'fresh') return;
				for (const listener of [...this.apiListeners]) {
					try {
						listener();
					} catch (error) {
						// A fault in another plugin must not stop the export.
						console.error('A Link Graph API listener failed', error);
					}
				}
			}),
		);
		this.api = createApi({
			graph: () =>
				this.app.workspace.layoutReady ? this.graphs.forView(this.scheduler.pending) : null,
			resolve: (linkpath, from) =>
				this.app.metadataCache.getFirstLinkpathDest(linkpath, from)?.path ?? null,
			parseLink: parseLinktext,
			subscribe: (callback) => {
				this.apiListeners.add(callback);
				return () => void this.apiListeners.delete(callback);
			},
		});
		this.app.workspace.trigger(API_EVENT);
	}

	private registerQueries() {
		// Built on demand without writing, so it works when this device does not write.
		const current = () => (this.app.workspace.layoutReady ? this.graphs.get() : null);
		const resolve = (name: string) =>
			this.app.metadataCache.getFirstLinkpathDest(name, '')?.path ?? null;
		// The CLI arrived in Obsidian 1.12.2. Older versions get the export only.
		const state = () => ({
			pluginVersion: this.manifest.version,
			vault: this.app.vault.getName(),
			configDir: this.app.vault.configDir,
			settings: this.store.committed,
			writesHere: this.writesHere(),
			graphBuiltAt: this.graphs.builtAt,
		});
		registerCommands(this, cliCommands(current, resolve, state), (message, error) =>
			console.error(message, error),
		);
	}

	/** Obsidian leaves a base open from before the plugin was enabled blank. */
	private async restoreGraphViews() {
		for (const leaf of this.app.workspace.getLeavesOfType('bases')) {
			try {
				await this.restoreGraphView(leaf);
			} catch (error) {
				console.error('Could not restore a graph view', error);
			}
		}
	}

	private async restoreGraphView(leaf: WorkspaceLeaf) {
		const saved = leaf.getViewState();
		const { file: path, viewName } = saved.state ?? {};
		const file = typeof path === 'string' ? this.app.vault.getFileByPath(path) : null;
		if (!file) return;
		const base: unknown = parseYaml(await this.app.vault.cachedRead(file));
		if (!showsViewType(base, viewName, VIEW_TYPE) || this.scheduler.stopped) return;
		// Setting the same state again does nothing, so go by way of an empty one.
		await leaf.setViewState({ type: 'empty' });
		await leaf.setViewState(saved);
	}

	private registerGraphView(): boolean {
		return registerView(
			this,
			VIEW_TYPE,
			() => {
				const GraphView = createGraphViewClass({
					graphs: this.graphs,
					waitMs: () => this.store.committed.waitMs,
					buildPending: () => this.scheduler.pending,
					views: this.views,
				});
				return {
					name: 'Graph',
					icon: 'lucide-git-fork',
					factory: (controller, containerEl) => new GraphView(controller, containerEl),
					options: () => [
						{ type: 'multitext', key: 'rels', displayName: 'Link types (empty for all)' },
						{
							type: 'dropdown',
							key: 'clickAction',
							displayName: 'Click action',
							default: 'open',
							options: { open: 'Open note', highlight: 'Highlight' },
						},
						{ type: 'toggle', key: 'arrows', displayName: 'Show arrows', default: true },
						{
							type: 'toggle',
							key: 'neighbours',
							displayName: 'Show neighbours outside the filter',
							default: false,
						},
						{
							type: 'toggle',
							key: 'unresolved',
							displayName: 'Show unresolved links',
							default: false,
						},
						{
							type: 'toggle',
							key: 'coreGroups',
							displayName: 'Use core graph colour groups',
							default: false,
						},
						{
							type: 'toggle',
							key: 'colourLinks',
							displayName: 'Colour links by type',
							default: false,
						},
					],
				};
			},
			(message, error) => console.error(message, error),
		);
	}

	private buildGraph(): MultiDirectedGraph {
		const { metadataCache, vault } = this.app;
		const settings = this.store.committed;
		const outputs = new Set(allOutputPaths(settings.outputPath));
		return build<TFile>(
			{
				files: vault.getFiles().filter((f) => !outputs.has(f.path)),
				getCache: (file) => metadataCache.getFileCache(file),
				resolve: (linkpath, from) => metadataCache.getFirstLinkpathDest(linkpath, from),
				parseLink: parseLinktext,
			},
			settings,
		);
	}

	private async rebuild(): Promise<WriteResult> {
		const settings = this.store.committed;
		const graph = this.graphs.refresh();
		const header = { pluginVersion: this.manifest.version, builtAt: new Date().toISOString() };
		return this.writer.writeAll(outputFiles(settings, graph, header));
	}
}
