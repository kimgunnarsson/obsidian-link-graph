import type { WriteResult } from './writer';

export interface SchedulerHost {
	waitMs(): number;
	/** The files the export may use. */
	outputPaths(): string[];
	writesHere(): boolean;
	/** Builds the graph and writes it. */
	rebuild(): Promise<WriteResult>;
	/** For a device that does not write: brings open views up to date. */
	refreshViews(): void;
	/** Something changed, so any graph held in memory is out of date. */
	invalidate(): void;
	notify(message: string): void;
	logError(message: string, error: unknown): void;
	setTimer(callback: () => void, ms: number): number;
	clearTimer(id: number): void;
}

/** Decides when to rebuild. Runs are queued so writes never overlap. */
export class Scheduler {
	private state: 'waiting' | 'running' | 'stopped' = 'waiting';
	private dirty = false;
	private timer: number | null = null;
	private queue: Promise<void> = Promise.resolve();
	private reported = new Set<string>();
	private queued = 0;

	constructor(private host: SchedulerHost) {}

	get stopped(): boolean {
		return this.state === 'stopped';
	}

	/** Whether a build is waiting or under way. */
	get pending(): boolean {
		return this.timer !== null || this.queued > 0;
	}

	/** Call once the layout is ready. Does nothing after stop(). */
	start(): void {
		if (this.state !== 'waiting') return;
		this.state = 'running';
		this.markDirty();
	}

	stop(): void {
		this.state = 'stopped';
		this.cancel();
	}

	/** A file was changed, renamed or deleted. */
	changed(path: string): void {
		if (!this.host.outputPaths().includes(path)) this.markDirty();
	}

	/** Creating the output file or its folders does not change the graph. */
	created(path: string): void {
		if (!this.host.outputPaths().some((p) => p.startsWith(`${path}/`))) this.changed(path);
	}

	resolved(): void {
		// Links may resolve differently now, even with no file event since the last build.
		this.host.invalidate();
		if (this.dirty) this.schedule();
	}

	markDirty(): void {
		this.host.invalidate();
		this.dirty = true;
		this.schedule();
	}

	/** Rebuilds now and says what happened. */
	runManually(): Promise<void> {
		if (this.state !== 'running') {
			this.host.notify('Link Graph is not ready yet');
			return Promise.resolve();
		}
		return this.run(true);
	}

	private schedule(): void {
		if (this.state !== 'running') return;
		this.cancel();
		this.timer = this.host.setTimer(() => void this.run(false), this.host.waitMs());
	}

	private cancel(): void {
		if (this.timer !== null) this.host.clearTimer(this.timer);
		this.timer = null;
	}

	private run(manual: boolean): Promise<void> {
		this.cancel();
		this.queued++;
		this.queue = this.queue.then(async () => {
			this.queued--;
			if (this.state !== 'running') return;
			if (!this.host.writesHere()) {
				if (manual) this.host.notify('Writing is turned off on this device');
				try {
					this.host.refreshViews();
				} catch (error) {
					this.host.logError('Link Graph export failed', error);
				}
				return;
			}
			this.dirty = false;
			try {
				const result = await this.host.rebuild();
				// After a success, the same error is news again.
				this.reported.clear();
				if (manual) this.host.notify(`Link Graph export ${result}`);
			} catch (error) {
				this.dirty = true;
				this.host.logError('Link Graph export failed', error);
				const message = error instanceof Error ? error.message : String(error);
				if (manual || !this.reported.has(message)) {
					this.host.notify(`Link Graph export failed: ${message}`);
				}
				this.reported.add(message);
			}
		});
		return this.queue;
	}
}
