import {
	BasesView,
	getAllTags,
	ItemView,
	Keymap,
	normalizePath,
	Platform,
	QueryController,
	setIcon,
	setTooltip,
} from 'obsidian';
import { DirectedGraph, MultiDirectedGraph } from 'graphology';
import type { GraphCache, GraphEvent } from './graph-cache';
import { Colours, nodeLook } from './graph-style';
import {
	baseGroups,
	Colouring,
	colouring,
	CoreWatch,
	LegendRow,
	Note,
	PALETTE,
	rgbColour,
	Tint,
} from './groups';
import { Link, LinkRow, linkRows, relTones } from './link-colours';
import {
	Chunks,
	DEFAULT_FORCES,
	ForceKey,
	Forces,
	Physics,
	sameForces,
	SAVE_MS,
	Saver,
	settleTicks,
} from './forces';
import { ForcesPanel } from './forces-panel';
import { Plan, planLayout, Point } from './layout';
import {
	CAMERA_MS,
	FrameLoop,
	Gesture,
	Hover,
	Approach,
	arrowAlpha,
	HOVER_TAU_MS,
	lerp,
	MAX_MOBILE_PHYSICS_NODES,
	MAX_PHYSICS_NODES,
	normaliseColour,
	Paint,
	readable,
	Redraw,
	Sizing,
	Ticks,
	followPointer,
	TRANSITION_MS,
	Tween,
	ZOOM_MS,
} from './motion';
import * as selecting from './selection';
import { Lit } from './highlight';
import { createRenderer, Lighting, NoWebGL2, Renderer, Theme } from './sigma-adapter';
import {
	displayGraph,
	inputKey,
	MAX_MOBILE_NODES,
	MAX_VIEW_NODES,
	modeButton,
	tooLargeMessage,
	unknownRels,
	viewOptions,
} from './view-model';

/**
 * How a fresh drawing opens: the simulation in motion, or, for a graph too big for
 * that, redrawn now and then while it is worked out.
 */
type Opening = 'animate' | 'slices';

/** How often a big graph is redrawn while its layout is worked out. */
const REDRAW_MS = 250;

/** The most of a frame that simulation ticks may take. */
const TICK_MS = 8;

/** Above this many nodes, the first drawing is spread over several tasks. */
const DRAW_APART_ABOVE = 500;

export const VIEW_TYPE = 'link-graph';

export interface ViewHost {
	graphs: GraphCache;
	waitMs(): number;
	/** Whether the scheduler has a build on the way. */
	buildPending(): boolean;
	/** Open views, so unloading the plugin can free them. Obsidian does not. */
	views: Set<{ destroy(): void }>;
}

/** Where a node is and how large, for easing from one drawing to the next. */
type Placed = Point & { size: number };

const SWATCHES = [
	'node',
	'line',
	'text',
	'dim',
	'unresolved',
	'focused',
	'background',
	...PALETTE,
] as const;
type Palette = Colours & Theme & Record<(typeof PALETTE)[number], string>;

/** How long a passing message stays. */
const NOTICE_MS = 4000;

/** How long a slider must rest before a layout that is not animated runs. */
const RESHAPE_MS = 200;

/** For a swatch whose colour cannot be read. */
const FALLBACKS: Record<(typeof SWATCHES)[number], string> = {
	node: 'rgb(153, 153, 153)',
	line: 'rgb(90, 90, 90)',
	text: 'rgb(128, 128, 128)',
	unresolved: 'rgb(100, 100, 100)',
	dim: 'rgb(110, 110, 110)',
	focused: 'rgb(138, 92, 245)',
	background: 'rgb(30, 30, 30)',
	red: 'rgb(233, 49, 71)',
	orange: 'rgb(236, 117, 0)',
	yellow: 'rgb(224, 172, 0)',
	green: 'rgb(8, 185, 78)',
	cyan: 'rgb(0, 191, 188)',
	blue: 'rgb(8, 109, 221)',
	purple: 'rgb(120, 82, 238)',
	pink: 'rgb(213, 57, 132)',
};

/** How often `graph.json` is looked at for a change, while its groups are in use. */
const CORE_POLL_MS = 5000;

/** Lets the browser read any colour it knows, by painting one pixel of it. */
function painter(): Paint {
	const context = createEl('canvas').getContext('2d', { willReadFrequently: true });
	return (colour) => {
		if (!context) return null;
		// A value it cannot read leaves the style as it was.
		const styles = ['#000000', '#ffffff'].map((before) => {
			context.fillStyle = before;
			context.fillStyle = colour;
			return context.fillStyle;
		});
		if (styles[0] !== styles[1]) return null;
		context.clearRect(0, 0, 1, 1);
		context.fillRect(0, 0, 1, 1);
		return context.getImageData(0, 0, 1, 1).data;
	};
}

/** A function, because `BasesView` does not exist before Obsidian 1.10. */
export function createGraphViewClass(host: ViewHost) {
	return class GraphView extends BasesView {
		type = VIEW_TYPE;

		private root: HTMLElement;
		private canvas: HTMLElement;
		private message: HTMLElement;
		private swatches: Record<string, HTMLElement> = {};
		private renderer: Renderer | null = null;
		/** The graph the renderer is drawing. */
		private graph: DirectedGraph | null = null;
		/** A renderer set up ahead of its first graph. */
		private warmed: Renderer | null = null;
		private palette: Palette | null = null;
		private readonly hovering = new Hover();
		/** Whether clicks highlight, and what they have pinned. */
		private highlighting = false;
		private selection: selecting.Selection = null;
		/** What each hover layer that is not a single node lights up. */
		private readonly lit = new Map<string, Lit>();
		private legend: HTMLDetailsElement;
		private legendRows: HTMLElement;
		/** The colour of each node in a group, and what was drawn from it. */
		private colours: Colouring = { tints: new Map(), legend: [] };
		private coloured = '';
		/** The legend's link types, when links are coloured by them. */
		private links: LinkRow[] = [];
		private colourLinks = false;
		/** The core graph's groups, while this view asks for them. */
		private core: CoreWatch;
		private notice: selecting.Notice;
		/** The opacity of arrowheads, which eases after the zoom. */
		private arrows = new Approach(arrowAlpha(1));
		private readonly sizing = new Sizing();
		private readonly ticks = new Ticks();
		private unfollow: () => void = () => {};
		/** Nodes gliding from where they were to where the new layout puts them. */
		private moving: { from: Map<string, Placed>; to: Map<string, Placed>; by: Tween } | null =
			null;
		private appearing: { keys: Set<string>; by: Tween } | null = null;
		/** The sliders' values, and the simulation behind live movement. */
		private forces: Forces = DEFAULT_FORCES;
		private physics: Physics | null = null;
		private panel: ForcesPanel;
		/** Slider values on their way into the view's settings. */
		private saver: Saver;
		private reshaping: number | null = null;
		/** A layout worked out over several frames, and what it is for. */
		private chunks: Chunks;
		private job: 'layout' | 'reshape' | null = null;
		/** A big graph on screen whose layout is still being worked out. */
		private progressive: { dragged: Set<string> } | null = null;
		/** What is on screen was left half laid out, so the next drawing starts over. */
		private reseed = false;
		/** The sliders moved while a new drawing was on its way. */
		private reshapeAfter = false;
		private readonly gesture = new Gesture();
		private readonly redraw = new Redraw();
		/** As `redraw`, for what changes every node's look. */
		private readonly restyling = new Redraw();
		/** What hovering each node lights up, in the graph as drawn. */
		private readonly around = new Map<string, Lit>();
		private readonly paint = painter();
		/** From the pointer to the dragged node, so a drag by its label does not jump. */
		private grip: Point = { x: 0, y: 0 };
		private loop: FrameLoop;
		private controls: HTMLElement;
		private fit: HTMLButtonElement;
		private mode: HTMLButtonElement;
		private input = '';
		private shown = '';
		private timer: number | null = null;
		private destroyed = false;
		private stops: (() => void)[] = [];

		constructor(controller: QueryController, containerEl: HTMLElement) {
			super(controller);
			this.root = containerEl.createDiv({ cls: 'link-graph-view' });
			this.canvas = this.root.createDiv({ cls: 'link-graph-canvas' });
			this.message = this.root.createDiv({ cls: 'link-graph-message' });
			// Buttons, then the Forces panel, then the legend, one under another.
			const side = this.root.createDiv({ cls: 'link-graph-side' });
			this.notice = new selecting.Notice(
				(text) => this.message.setText(text),
				(callback) => window.setTimeout(callback, NOTICE_MS),
				(timer) => window.clearTimeout(timer),
			);
			this.controls = side.createDiv({ cls: 'link-graph-controls' });
			this.mode = this.controls.createEl('button', {
				cls: 'link-graph-mode',
				attr: { type: 'button' },
			});
			this.showMode('open');
			this.fit = this.controls.createEl('button', {
				cls: 'link-graph-fit',
				text: 'Fit',
				attr: { type: 'button', 'aria-label': 'Fit graph to view' },
			});
			this.saver = new Saver(
				(key, value) => this.config.set(key, value),
				(callback) => window.setTimeout(callback, SAVE_MS),
				(timer) => window.clearTimeout(timer),
			);
			this.panel = new ForcesPanel(
				side,
				this.controls,
				(forces) => {
					const before = this.forces;
					this.forces = forces;
					for (const key of Object.keys(forces) as ForceKey[]) {
						if (forces[key] !== before[key]) this.saver.set(key, forces[key]);
					}
					this.reshape();
				},
				() => this.saver.flush(),
			);
			this.controls.hide();
			this.loop = new FrameLoop(
				(callback) => this.root.win.requestAnimationFrame(callback),
				(handle) => this.root.win.cancelAnimationFrame(handle),
				() => this.frame(),
			);
			this.chunks = new Chunks(
				(callback) => this.root.win.requestAnimationFrame(callback),
				(handle) => this.root.win.cancelAnimationFrame(handle),
				() => this.now(),
			);
			this.core = this.watchCore();
			this.legend = side.createEl('details', {
				cls: 'link-graph-legend',
				attr: { open: '' },
			});
			this.legend.createEl('summary', { text: 'Legend' });
			this.legendRows = this.legend.createDiv();
			this.legend.hide();
			for (const name of SWATCHES) {
				this.swatches[name] = this.root.createDiv({
					cls: ['link-graph-swatch', `is-${name}`],
				});
			}
		}

		onload(): void {
			host.views.add(this);
			// Focusable, so that Escape reaches it after a click.
			this.root.tabIndex = -1;
			this.registerDomEvent(this.root, 'keydown', (event) => this.escape(event));
			// And while this is the active leaf with the focus on nothing in the view.
			const doc = this.root.doc;
			const escape = (event: KeyboardEvent) => {
				if (!this.root.contains(doc.activeElement)) this.escape(event);
			};
			doc.addEventListener('keydown', escape);
			this.stops.push(() => doc.removeEventListener('keydown', escape));
			const observer = new ResizeObserver(() => this.sized());
			observer.observe(this.canvas);
			this.stops.push(() => observer.disconnect());
			this.stops.push(host.graphs.subscribe((event) => this.graphChanged(event)));
			// Not registerEvent: a disabled plugin's views are destroyed but not unloaded.
			const styled = this.app.workspace.on('css-change', () => this.restyle());
			this.stops.push(() => this.app.workspace.offref(styled));
			// A hidden window reports no resizes, so look again when a tab is shown.
			for (const ref of [
				this.app.workspace.on('layout-change', () => this.sized()),
				this.app.workspace.on('active-leaf-change', () => this.sized()),
			]) {
				this.stops.push(() => this.app.workspace.offref(ref));
			}
			const fit = () => this.fitView();
			this.fit.addEventListener('click', fit);
			this.stops.push(() => this.fit.removeEventListener('click', fit));
			const toggle = () => this.toggleMode();
			this.mode.addEventListener('click', toggle);
			this.stops.push(() => this.mode.removeEventListener('click', toggle));
			// A release can go unseen: stop dragging when the pointer or window is lost.
			const lost = () => this.endDrag();
			const win = this.root.win;
			this.canvas.addEventListener('pointercancel', lost);
			win.addEventListener('blur', lost);
			this.stops.push(() => {
				this.canvas.removeEventListener('pointercancel', lost);
				win.removeEventListener('blur', lost);
				this.unfollow();
			});
		}

		onunload(): void {
			this.destroy();
		}

		onDataUpdated(): void {
			this.schedule(50);
		}

		destroy(): void {
			if (this.destroyed) return;
			this.destroyed = true;
			if (this.timer !== null) window.clearTimeout(this.timer);
			this.abandon();
			this.notice.end();
			this.saver.flush();
			this.panel.destroy();
			this.core.want(false);
			for (const stop of this.stops) stop();
			this.loop.stop();
			this.renderer?.kill();
			this.warmed?.kill();
			this.renderer = this.warmed = this.graph = null;
			this.root.remove();
			host.views.delete(this);
		}

		private graphChanged(event: GraphEvent) {
			if (event === 'failed') {
				this.notice.stand('The graph could not be built. See the developer console.');
				// Draw again, and clear the message, after the next good build.
				this.input = this.shown = '';
				return;
			}
			// After the scheduler's own rebuild, so that one is used when there is one.
			this.schedule(event === 'fresh' ? 0 : host.waitMs() + 100);
		}

		private schedule(ms: number) {
			if (this.destroyed) return;
			if (this.timer !== null) window.clearTimeout(this.timer);
			this.timer = window.setTimeout(() => {
				this.timer = null;
				this.app.workspace.onLayoutReady(() => this.render());
			}, ms);
		}

		private render() {
			if (this.destroyed || !this.data) return;
			try {
				this.draw();
				this.core.want(viewOptions((key) => this.config.get(key)).coreGroups);
				this.recolour();
			} catch (error) {
				this.failed(error);
			}
		}

		private draw() {
			const paths = this.data.data.map((entry) => entry.file.path);
			// Sliders not yet written still count.
			const options = viewOptions(this.saver.over((key) => this.config.get(key)));
			const graph = host.graphs.forView(host.buildPending());
			// The first build is on its way, and will say when it is done.
			if (!graph) return;
			const input = inputKey(paths, options, host.graphs.version);
			if (input === this.input) return;
			this.input = input;
			// Changed from outside the panel: another pane, or the file itself.
			const reshaped = !sameForces(options.forces, this.forces);
			this.forces = options.forces;
			if (reshaped) this.panel.show(options.forces);

			this.colourLinks = options.colourLinks;
			// Most edits leave the picture alone; do not lay it out again for those.
			// (An opening that is interrupted starts over, from the same seed.)
			this.showMode(options.clickAction);
			const max = Platform.isMobile ? MAX_MOBILE_NODES : MAX_VIEW_NODES;
			const display = displayGraph(paths, graph, options, max);
			const unknown = unknownRels(graph, options);
			const shown = JSON.stringify([display, options.arrows, options.colourLinks, unknown]);
			// A drawing on its way was made for the old forces, so make it again.
			const stale = reshaped && this.job === 'layout';
			if (shown === this.shown && !stale) {
				if (reshaped) this.reshape();
				return;
			}
			this.shown = shown;

			if (display.tooLarge) {
				this.showMessage(tooLargeMessage(display.count, display.entries, max));
				return;
			}
			const message = unknown.length > 0 ? `No links of type: ${unknown.join(', ')}` : '';
			// Its result is about to be laid over; do it again afterwards.
			if (this.job === 'reshape') this.reshapeAfter = true;
			this.finishMoving();
			// Half way through an opening there are no positions worth keeping.
			const fresh = !this.renderer || this.unfinished() || this.reseed;
			const plan = planLayout(
				display.nodes,
				display.edges,
				fresh ? () => undefined : (key) => this.placedAt(key),
				this.forces,
			);
			const opening: Opening | null =
				!fresh || plan.ticks === 0 || this.duration(1) === 0
					? null
					: this.withinCap(display.nodes.length)
						? 'animate'
						: 'slices';
			this.dropProgressive();
			this.job = 'layout';
			// Setting up the renderer and drawing are each some 100 ms for a big graph,
			// so there they are tasks of their own, after the layout's last.
			// An opening has no layout to wait through first, so it gets one here.
			const apart = opening !== null || display.nodes.length > DRAW_APART_ABOVE;
			let laid = opening !== null;
			this.chunks.run(
				(over) => {
					if (!laid) {
						laid = plan.work(over);
						return laid && !apart;
					}
					if (!apart || this.renderer || this.warmed) return true;
					this.warmed = this.createRenderer(new DirectedGraph());
					return false;
				},
				() => {
					this.job = null;
					this.present(plan, options.arrows, message, opening);
				},
				// This also takes down "Laying out…".
				(error) => this.failed(error),
			);
			// Until then the old picture stays, if there is one.
			if (this.chunks.running && !this.renderer) this.notice.stand('Laying out…');
		}

		private placedAt(key: string): Placed | undefined {
			const current = this.graph;
			return current?.hasNode(key)
				? {
						x: current.getNodeAttribute(key, 'x') as number,
						y: current.getNodeAttribute(key, 'y') as number,
						size: current.getNodeAttribute(key, 'size') as number,
					}
				: undefined;
		}

		private dropProgressive() {
			if (this.progressive) this.reseed = true;
			this.progressive = null;
		}

		/** Whether an opening is under way, so positions are not final. */
		private unfinished(): boolean {
			return this.progressive !== null || (this.physics?.opening ?? false);
		}

		/** Shows a layout: finished, or about to open. */
		private present(
			plan: Plan,
			arrows: boolean,
			message: string,
			opening: Opening | null = null,
		) {
			try {
				this.notice.stand(message);
				this.reseed = false;
				// A layout still in motion carries on in the new graph.
				const running = !opening && (this.physics?.running ?? false);
				this.finishMoving();
				this.endDrag();
				this.physics = null;
				const was = (key: string) => this.placedAt(key);
				const drawing = plan.finish(was);
				for (const [id, { nodes }] of this.lit) {
					if (![...nodes].every((key) => drawing.hasNode(key))) this.lit.delete(id);
				}
				this.hovering.keep((key) => this.lit.has(key) || drawing.hasNode(key));
				this.around.clear();

				if (!this.renderer) this.mount(drawing, opening);
				else if (opening) this.reopen(this.renderer, drawing);
				else this.update(this.renderer, drawing, was);
				this.renderer?.configure({ arrows });
				if (opening === 'animate') {
					this.physics = plan.physics;
					this.ticks.reset();
					this.loop.start();
				} else if (opening === 'slices') this.proceed(plan, message);
				const moved = this.reshapeAfter;
				this.reshapeAfter = false;
				// Motion carried over from before the update leaves the old notes where
				// they are until it has settled. A slider moved since then moves them all.
				if (moved) this.reshape();
				else if (running) this.reshape(plan.ticks > 0 ? plan.held : undefined);
				if (this.selection) {
					const has = (key: string) => drawing.hasNode(key);
					const find = (from: string, to: string) => selecting.pathIn(drawing, from, to);
					const before = this.selection;
					this.select(selecting.update(before, has, find));
					if (selecting.brokePath(before, this.selection)) this.flashNoPath();
				}
				this.recolour();
			} catch (error) {
				this.failed(error);
			}
		}

		/** Works out a big graph's layout behind it, showing how far it has got. */
		private proceed(plan: Plan, message: string) {
			const progressive = (this.progressive = { dragged: new Set<string>() });
			this.job = 'layout';
			this.notice.stand('Laying out…');
			const show = () => {
				plan.finish(undefined, progressive.dragged);
				this.renderer?.follow(false, true);
			};
			let shown = this.now();
			// A redraw and a slice of the layout never share a frame: sigma takes in
			// what has moved in the frame after. The seeded picture is the first.
			let wait = 2;
			let laid = false;
			this.chunks.run(
				(over) => {
					if (wait > 0) {
						wait--;
						return false;
					}
					if (laid) {
						show();
						return true;
					}
					if (this.now() - shown >= REDRAW_MS) {
						shown = this.now();
						show();
						wait = 1;
					} else laid = plan.work(over);
					return false;
				},
				() => {
					this.job = this.progressive = null;
					this.notice.stand(message);
					// To the final framing, if the camera has been left alone.
					this.loop.start();
					if (this.reshapeAfter) {
						this.reshapeAfter = false;
						this.reshape();
					}
				},
				(error) => this.failed(error),
			);
		}

		private failed(error: unknown) {
			console.error('Graph view failed', error);
			this.showMessage(
				error instanceof NoWebGL2
					? error.message
					: 'The graph could not be drawn here. See the developer console.',
			);
			// Try again on the next change.
			this.input = this.shown = '';
		}

		private contextLost() {
			this.showMessage(
				'The graph view lost its graphics context. Reopen the view to restore it.',
			);
			this.input = this.shown = '';
		}

		/** Drops any layout on its way. */
		private abandon() {
			if (this.reshaping !== null) window.clearTimeout(this.reshaping);
			this.reshaping = null;
			this.chunks.cancel();
			this.job = null;
			this.dropProgressive();
		}

		/** Drops a drawing on its way, to make it again with what holds now. */
		private interrupt() {
			this.abandon();
			this.input = this.shown = '';
			this.schedule(0);
		}

		/**
		 * The first picture fades in: a finished layout with a short zoom, an opening one
		 * framed as it stands. Setting
		 * sigma up is one task that is not sliced: about 250 to 300 ms at 2,000 notes, once.
		 * The node limit caps it, and core takes as long to open a big graph.
		 */
		private mount(graph: DirectedGraph, opening: Opening | null) {
			this.canvas.addClass('is-entering');
			this.graph = graph;
			let renderer = this.warmed;
			const warmed = renderer !== null;
			this.warmed = null;
			if (renderer) renderer.setGraph(graph, 0, opening !== null);
			else renderer = this.createRenderer(graph);
			this.renderer = renderer;
			this.controls.show();
			this.sizing.reset();
			this.sizing.update(this.canvas.clientWidth, this.canvas.clientHeight);
			// A renderer set up ahead is following already.
			if (opening && !warmed) renderer.startFollow();
			this.settleArrows(!opening);
			if (!opening) renderer.zoomIn(this.duration(CAMERA_MS));
			// Styles must have applied once for the fade to run.
			void this.canvas.offsetWidth;
			this.canvas.removeClass('is-entering');
		}

		/** Starts an opening over, in the renderer there is. */
		private reopen(renderer: Renderer, graph: DirectedGraph) {
			this.graph = graph;
			renderer.setGraph(graph, 0, true);
		}

		private update(
			renderer: Renderer,
			graph: DirectedGraph,
			was: (key: string) => Placed | undefined,
		) {
			const from = new Map<string, Placed>();
			const to = new Map<string, Placed>();
			const added = new Set<string>();
			const ms = this.duration(TRANSITION_MS);
			graph.forEachNode((key, { x, y, size }) => {
				const old = was(key);
				if (!old) added.add(key);
				else if (old.x !== x || old.y !== y || old.size !== size) {
					from.set(key, old);
					to.set(key, { x: x as number, y: y as number, size: size as number });
				}
			});
			// Mostly new: frame it afresh, not by where the old one was dragged to.
			if (added.size > graph.order / 5) renderer.releaseFrame();
			if (ms > 0) {
				for (const [key, old] of from) graph.mergeNodeAttributes(key, old);
				const now = this.now();
				if (from.size > 0) {
					this.moving = { from, to, by: new Tween() };
					this.moving.by.to(1, now, ms);
				}
				if (added.size > 0) {
					this.appearing = { keys: added, by: new Tween() };
					this.appearing.by.to(1, now, ms);
				}
			}
			this.graph = graph;
			renderer.setGraph(graph, this.duration(HOVER_TAU_MS));
			this.loop.start();
		}

		private showMessage(text: string) {
			this.gesture.release();
			this.moving = this.appearing = this.physics = null;
			this.panel.close();
			this.abandon();
			this.reshapeAfter = false;
			this.hovering.keep(() => false);
			this.selection = null;
			this.lit.clear();
			this.around.clear();
			this.coloured = '';
			this.links = [];
			this.legend.hide();
			this.canvas.removeClasses(['is-over-node', 'is-pressed', 'is-dragging']);
			this.controls.hide();
			this.renderer?.kill();
			this.warmed?.kill();
			this.renderer = this.warmed = this.graph = null;
			this.notice.stand(text);
		}

		private createRenderer(graph: DirectedGraph): Renderer {
			return createRenderer(this.canvas, graph, {
				theme: this.readPalette(),
				zoomMs: this.duration(CAMERA_MS),
				hoverMs: this.duration(ZOOM_MS),
				node: (key, attributes) => this.styleNode(key, attributes),
				lighting: () => this.lighting(),
				edge: (_, { tone }) => this.palette![tone as keyof Palette],
				contextLost: () => this.contextLost(),
				zoomed: () => this.zoomed(),
				now: () => this.now(),
				enterNode: (key) => {
					this.canvas.addClass('is-over-node');
					if (this.gesture.node === null) this.hover(key);
				},
				leaveNode: () => {
					this.canvas.removeClass('is-over-node');
					if (this.gesture.node === null) this.hover(null);
				},
				press: (node, at) => {
					this.gesture.press(node, at);
					if (node === null) return;
					this.canvas.addClass('is-pressed');
					this.follow();
				},
				move: (at, keepCamera) => this.dragTo(at, keepCamera),
				release: () => this.drop(this.gesture.release()),
				click: (node, event, count) => {
					if (this.gesture.opens(count)) this.clicked(node, event);
				},
				clickEmpty: () => this.clear(),
				zoomsOnNode: () => this.highlighting,
			});
		}

		private styleNode(key: string, { kind }: Record<string, unknown>) {
			return nodeLook(this.palette!, {
				kind: kind as string | undefined,
				presence: this.appearing?.keys.has(key) ? this.appearing.by.value(this.now()) : 1,
				group: this.tintOf(key),
			});
		}

		/** What is hovered or pinned, each on its way in or out. */
		private lighting(): Lighting {
			const now = this.now();
			const pinned = this.selectionKey();
			return {
				layers: this.hovering.weights(now).map(([key, weight]) => ({
					key,
					weight,
					lit: this.lit.get(key) ?? this.litBy(key),
					reserved: key === this.hovering.current || key === pinned,
				})),
				arrows: this.arrows.value(now),
				moves: this.duration(1) > 0,
			};
		}

		/** What hovering a node lights up: itself, its neighbours and its links. */
		private litBy(key: string): Lit {
			let lit = this.around.get(key);
			if (!lit) {
				const graph = this.graph!;
				const there = graph.hasNode(key);
				lit = {
					focus: new Set([key]),
					nodes: new Set(there ? [key, ...graph.neighbors(key)] : [key]),
					edges: new Set(there ? graph.edges(key) : []),
					keep: this.colourLinks,
				};
				this.around.set(key, lit);
			}
			return lit;
		}

		private tintOf(key: string): string | undefined {
			const tint = this.colours.tints.get(key);
			return tint && this.tintColour(tint);
		}

		private tintColour(tint: Tint): string {
			// The core graph's colours are the user's own choice, and stay as they are.
			return 'palette' in tint ? this.palette![tint.palette] : rgbColour(tint.rgb);
		}

		/** What a group query may ask about a node's file. */
		private facts(key: string): Note | null {
			const file = this.app.vault.getFileByPath(key);
			if (!file) return null;
			const cache = this.app.metadataCache.getFileCache(file);
			return {
				path: file.path,
				name: file.name,
				tags: (cache && getAllTags(cache)) ?? [],
				frontmatter: cache?.frontmatter ?? {},
			};
		}

		/** Gives nodes their group colours, and lists the groups. Positions stay. */
		private recolour() {
			const { graph } = this;
			if (this.destroyed || !graph || !this.data) return;
			// The graph the view draws from: excluded notes are not in it.
			const held = host.graphs.forView(host.buildPending());
			const next = colouring(
				graph.mapNodes((key, { kind }) => ({
					key,
					kind: kind as string,
					known: held?.hasNode(key) ?? false,
				})),
				baseGroups(this.data.groupedData),
				this.core.groups,
				(key) => this.facts(key),
			);
			const links = this.colourLinks && held ? this.linkTypes(graph, held) : [];
			const drawn = JSON.stringify([[...next.tints], next.legend, links]);
			if (drawn === this.coloured) return;
			this.coloured = drawn;
			this.colours = next;
			this.links = links;
			// A row under the pointer is about to go, with no leave event.
			if (this.hovering.current?.startsWith('\t')) this.hover(null);
			this.showLegend(next.legend);
			this.renderer?.restyle();
		}

		/** The link types drawn, coloured as among all those in the vault. */
		private linkTypes(graph: DirectedGraph, held: MultiDirectedGraph): LinkRow[] {
			const links = graph.mapEdges(
				(key, { rels }, source, target): Link => ({
					key,
					source,
					target,
					rels: (rels ?? []) as string[],
				}),
			);
			return linkRows(links, relTones(held.mapEdges((_, { rel }) => rel as string)));
		}

		private showLegend(rows: LegendRow[]) {
			if (!this.palette) return;
			this.legendRows.empty();
			this.legend.toggle(rows.length + this.links.length > 0);
			rows.forEach((row, i) => {
				const item = this.legendRows.createDiv({
					cls: 'link-graph-legend-row',
					attr: { tabindex: '0' },
				});
				const dot = item.createSpan({ cls: 'link-graph-legend-dot' });
				if (row.tint) dot.setCssProps({ '--link-graph-group': this.tintColour(row.tint) });
				item.createSpan({ cls: 'link-graph-legend-name', text: row.name });
				if (!row.supported) {
					item.addClass('is-unsupported');
					setTooltip(
						item,
						'Not supported here: uses search features beyond paths, tags and properties.',
					);
					return;
				}
				// Listeners go with the row when the legend is next emptied.
				for (const type of ['mouseenter', 'focus']) {
					item.addEventListener(type, () => this.lightGroup(i, row.members));
				}
				for (const type of ['mouseleave', 'blur']) {
					item.addEventListener(type, () => this.hover(null));
				}
			});
			this.showLinkTypes();
		}

		private showLinkTypes() {
			if (this.links.length === 0) return;
			this.legendRows.createDiv({ cls: 'link-graph-legend-heading', text: 'Link types' });
			this.links.forEach(({ name, tone, edges, nodes }, i) => {
				const item = this.legendRows.createDiv({
					cls: 'link-graph-legend-row',
					attr: { tabindex: '0' },
				});
				const line = item.createSpan({ cls: 'link-graph-legend-line' });
				if (tone) line.setCssProps({ '--link-graph-group': this.palette![tone] });
				item.createSpan({ cls: 'link-graph-legend-name', text: name });
				const light = () => {
					// No node's key holds a tab.
					const id = `\tlinks ${i}`;
					this.lit.set(id, {
						focus: new Set(),
						nodes: new Set(nodes),
						edges: new Set(edges),
						keep: true,
					});
					this.hover(id);
				};
				for (const type of ['mouseenter', 'focus']) item.addEventListener(type, light);
				for (const type of ['mouseleave', 'blur']) {
					item.addEventListener(type, () => this.hover(null));
				}
			});
		}

		/** Keeps a group's nodes as they are and fades the rest, as a hover does. */
		private lightGroup(index: number, members: string[]) {
			if (members.length === 0) return;
			// No node's key holds a tab.
			const id = `\tgroup ${index}`;
			this.lit.set(id, { focus: new Set(), nodes: new Set(members), edges: new Set() });
			this.hover(id);
		}

		private watchCore(): CoreWatch {
			const { vault } = this.app;
			const path = normalizePath(`${vault.configDir}/graph.json`);
			return new CoreWatch(
				{
					stat: () => vault.adapter.stat(path),
					read: () => vault.adapter.read(path),
					every: (tick) => {
						const timer = window.setInterval(tick, CORE_POLL_MS);
						return () => window.clearInterval(timer);
					},
				},
				() => this.recolour(),
			);
		}

		private clicked(node: string, event: MouseEvent | TouchEvent) {
			const { graph } = this;
			if (!this.highlighting || !graph) return this.open(node, event);
			const result = selecting.click(
				this.selection,
				node,
				Boolean(Keymap.isModEvent(event)),
				(from, to) => selecting.pathIn(graph, from, to),
			);
			if (result.open) return this.open(node, event);
			this.root.focus({ preventScroll: true });
			this.select(result.selection);
			if (result.noPath) this.flashNoPath();
		}

		private flashNoPath() {
			const { graph, selection } = this;
			if (!graph || !selection?.to) return;
			const name = (key: string) => graph.getNodeAttribute(key, 'label') as string;
			this.notice.flash(`No path between ${name(selection.from)} and ${name(selection.to)}`);
		}

		/** Pins what is selected, easing to it from whatever is lit now. */
		private select(selection: selecting.Selection) {
			this.selection = selection;
			this.notice.end();
			this.hover(null);
		}

		/** The name of the selection's hover layer. */
		private selectionKey(): string | null {
			if (!this.selection) return null;
			const { from, to, path } = this.selection;
			// No node's key holds a line break.
			return to === null ? from : `\n${JSON.stringify([from, to, path])}`;
		}

		/** The hover layer of the selection: a node, or a set kept in `lit`. */
		private selected(): string | null {
			const { selection, graph } = this;
			if (!selection || !graph) return null;
			const { from, to, path } = selection;
			const id = this.selectionKey()!;
			if (to === null) return id;
			const edges = (path ?? []).slice(1).flatMap((key, i) => {
				const before = path![i]!;
				return [graph.directedEdge(before, key), graph.directedEdge(key, before)];
			});
			const nodes = new Set(path ?? [from, to]);
			this.lit.set(id, {
				focus: nodes,
				nodes,
				edges: new Set(edges.filter((edge) => edge !== undefined)),
			});
			return id;
		}

		private clear() {
			if (this.selection) this.select(null);
		}

		private escape(event: KeyboardEvent) {
			const focused = this.root.doc.activeElement;
			const wanted = selecting.escapes(event, {
				// Something for Escape to undo: the open panel, or what is pinned.
				pinned: this.panel.isOpen || this.selection !== null,
				focusInside: this.root.contains(focused),
				leafActive:
					this.app.workspace.getActiveViewOfType(ItemView)?.containerEl.contains(this.root) ??
					false,
				typing: focused?.matches('input, textarea, [contenteditable="true"]') ?? false,
			});
			if (!wanted) return;
			event.preventDefault();
			if (this.panel.isOpen) this.panel.close();
			else this.clear();
		}

		private open(node: string, event: MouseEvent | TouchEvent) {
			// Opening a missing note would create it, and this plugin only reads.
			if (this.graph?.getNodeAttribute(node, 'kind') === 'unresolved') return;
			// Not openLinkText, which would read `#` in a name as a heading, or create
			// a note that has just been deleted.
			const file = this.app.vault.getFileByPath(node);
			if (file) void this.app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(file);
		}

		private dragTo(at: Point, keepCamera: () => void) {
			const { renderer, graph } = this;
			const step = this.gesture.move(at);
			if (step === 'free') return;
			// Otherwise the camera pans as the node moves, or during a shaky click.
			keepCamera();
			const { node } = this.gesture;
			if (step === 'held' || node === null || !renderer || !graph) return;
			if (step === 'start') {
				this.finishMoving();
				// Its result would put the node back.
				if (this.job === 'reshape') this.abandon();
				// Hold the framing, or it rescales as the node is pulled outwards.
				renderer.holdFrame();
				this.progressive?.dragged.add(node);
				this.canvas.addClass('is-dragging');
				this.hover(node);
				const from = renderer.toGraph(this.gesture.from);
				this.grip = {
					x: (graph.getNodeAttribute(node, 'x') as number) - from.x,
					y: (graph.getNodeAttribute(node, 'y') as number) - from.y,
				};
			}
			const { x, y } = renderer.toGraph(at);
			const to = { x: x + this.grip.x, y: y + this.grip.y };
			graph.mergeNodeAttributes(node, to);
			if (this.livePhysics()) {
				this.simulation(graph).hold(node, to);
				this.loop.start();
			}
		}

		/** The simulation in motion, or a new one from where the nodes are now. */
		private simulation(graph: DirectedGraph): Physics {
			if (this.physics?.running) return this.physics;
			const nodes = graph
				.mapNodes((key, { x, y }) => ({ key, x: x as number, y: y as number }))
				.sort((a, b) => (a.key < b.key ? -1 : 1));
			const links = graph.mapEdges((_, _a, source, target) => ({ source, target }));
			return (this.physics = new Physics(nodes, links, this.forces));
		}

		/** Moves the nodes to where the simulation has them. */
		private place(graph: DirectedGraph, physics: Physics) {
			graph.updateEachNodeAttributes(
				(key, attributes) => Object.assign(attributes, physics.at(key)),
				{ attributes: ['x', 'y'] },
			);
		}

		/** Lets the layout answer to the sliders, in motion where that is wanted. */
		private reshape(held: ReadonlySet<string> = new Set()) {
			if (this.job === 'layout') {
				// A big graph half laid out starts over, with the sliders as they are.
				this.reshapeAfter = !(this.progressive || this.reseed);
				this.interrupt();
				return;
			}
			const { graph, renderer } = this;
			if (!graph || !renderer || graph.order < 2) return;
			this.abandon();
			this.finishMoving();
			// Or the picture rescales to fit, and spreading out cannot be seen. An
			// opening is followed until it rests.
			if (!this.physics?.opening) renderer.holdFrame();
			this.physics?.set(this.forces);
			this.physics?.unfix();
			if (this.livePhysics()) {
				const physics = this.simulation(graph);
				for (const key of held) physics.fix(key);
				physics.reheat();
				this.loop.start();
				return;
			}
			this.reshaping = window.setTimeout(() => {
				this.reshaping = null;
				this.recompute();
			}, RESHAPE_MS);
		}

		/** The layout for the sliders as they are, then a jump to it. */
		private recompute() {
			const { graph } = this;
			if (!graph) return;
			if (this.job === 'layout') {
				this.reshapeAfter = true;
				return;
			}
			this.physics = null;
			const physics = this.simulation(graph);
			// A small graph goes where the motion would have taken it.
			const work = this.withinCap()
				? physics.cooling()
				: physics.settling(settleTicks(graph.order));
			this.job = 'reshape';
			this.chunks.run(
				work,
				() => {
					this.job = null;
					this.place(graph, physics);
					this.physics = null;
				},
				(error) => {
					// The graph as it stands is still good.
					console.error('Graph view failed', error);
					this.job = this.physics = null;
					this.notice.stand('The layout could not be updated. See the developer console.');
				},
			);
		}

		/**
		 * Keeps a press going over the Fit button, the message and beyond the pane, in
		 * a pop-out window too, where sigma's own listeners do not reach.
		 */
		private follow() {
			this.unfollow();
			this.unfollow = followPointer(
				this.root.win,
				(event) => {
					if (event.buttons === 0) return this.endDrag();
					const { left, top } = this.canvas.getBoundingClientRect();
					const at = { x: event.clientX - left, y: event.clientY - top };
					// The camera is sigma's listeners' to hold still.
					this.dragTo(at, () => {});
				},
				() => this.drop(this.gesture.release()),
			);
		}

		/** Ends a drag while the button may still be down. */
		private endDrag() {
			this.drop(this.gesture.cancel());
		}

		/** `node` is the one that was dragged, if any was. */
		private drop(node: string | null) {
			this.unfollow();
			this.unfollow = () => {};
			this.canvas.removeClasses(['is-pressed', 'is-dragging']);
			if (node === null) return;
			this.physics?.release(node);
			if (!this.canvas.hasClass('is-over-node')) this.hover(null);
			this.loop.start();
		}

		private withinCap(order = this.graph?.order ?? 0): boolean {
			const max = Platform.isMobile ? MAX_MOBILE_PHYSICS_NODES : MAX_PHYSICS_NODES;
			return order <= max;
		}

		private livePhysics(): boolean {
			return this.withinCap() && (this.graph?.order ?? 0) > 1 && this.duration(1) > 0;
		}

		private finishMoving() {
			const { graph } = this;
			for (const [key, at] of this.moving?.to ?? []) {
				if (graph?.hasNode(key)) graph.mergeNodeAttributes(key, at);
			}
			this.moving = this.appearing = null;
		}

		/** One animation frame. Returns whether there is more to animate. */
		private frame(): boolean {
			const { renderer, graph } = this;
			if (!renderer || !graph) return false;
			const now = this.now();
			if (this.moving) {
				const { from, to, by } = this.moving;
				const t = by.value(now);
				graph.updateEachNodeAttributes((key, attributes) => {
					const a = from.get(key);
					const b = to.get(key);
					if (a && b) {
						attributes.x = lerp(a.x, b.x, t);
						attributes.y = lerp(a.y, b.y, t);
						attributes.size = lerp(a.size, b.size, t);
					}
					return attributes;
				});
				if (by.done(now)) {
					this.moving = null;
					renderer.measure(this.duration(HOVER_TAU_MS));
				}
			}
			const { physics } = this;
			let placed = false;
			if (physics?.running) {
				const ticks = this.ticks.take(now);
				if (ticks > 0) {
					const end = now + TICK_MS;
					physics.step(ticks, () => this.now() >= end);
					this.place(graph, physics);
					placed = true;
				}
			} else {
				this.ticks.reset();
			}
			// A big graph's framing moves with its redraws, not between them.
			const framing =
				!this.progressive && renderer.follow(!physics?.running);
			const appearing = this.appearing && !this.appearing.by.done(now);
			if (!appearing) this.appearing = null;
			const resizing = renderer.easing();
			// Arrows go by the scale, which is on its way with the sizes.
			if (resizing) this.zoomed();
			const fading = !this.arrows.done(now) || !this.hovering.done(now);
			// The renderer redraws for moved nodes by itself; only new looks need asking for,
			// The arrows too: with no easing they change between one frame and the next.
			const target = `${this.hovering.current} ${this.arrows.value(now)}`;
			// and what is lit, which is far cheaper.
			// Moved nodes are restyled anyway, so sizes need no second pass then.
			if (this.restyling.due((resizing && !placed) || Boolean(appearing), '')) renderer.refresh();
			else if (this.redraw.due(fading, target)) renderer.highlight();
			// A pair that has faded out is done with.
			this.hovering.prune(this.lit, now);
			return Boolean(
				this.moving || appearing || resizing || fading || framing || physics?.running,
			);
		}

		private hover(node: string | null) {
			// With nothing under the pointer, what is pinned shows.
			const layer = node ?? this.selected();
			this.hovering.to(layer, this.now(), this.duration(HOVER_TAU_MS));
			this.hovering.prune(this.lit, this.now());
			this.loop.start();
		}

		/** The first real size frames the graph; a view can be built without one. */
		private sized() {
			const { renderer } = this;
			if (!renderer) return;
			const { clientWidth, clientHeight } = this.canvas;
			const size = this.sizing.update(clientWidth, clientHeight);
			if (size === 'none') return;
			renderer.resize();
			if (size !== 'first') return;
			renderer.fit(0);
			if (this.unfinished()) {
				renderer.startFollow();
				this.loop.start();
			}
			this.settleArrows();
		}

		/**
		 * Draws the arrows as they should be at this zoom, without easing. Just after a
		 * full draw, `restyle` can be left off.
		 */
		private settleArrows(restyle = true) {
			this.arrows = new Approach(arrowAlpha(this.renderer!.scale()));
			if (restyle) this.renderer!.refresh();
			else this.renderer!.highlight();
		}

		private zoomed() {
			if (!this.renderer) return;
			const goal = arrowAlpha(this.renderer.scale());
			if (goal === this.arrows.goal) return;
			this.arrows.to(goal, this.now(), this.duration(HOVER_TAU_MS));
			this.loop.start();
		}

		/** Saved with the view, as the "Click action" option is. */
		private toggleMode() {
			const { clickAction } = viewOptions((key) => this.config.get(key));
			const { next } = modeButton(clickAction);
			this.config.set('clickAction', next);
			this.showMode(next);
			// The mode changes no positions, so a graph already opening carries on.
			if (this.job === 'layout') {
				if (!this.progressive) this.interrupt();
			}
			else if (this.job === 'reshape') this.reshape();
		}

		/** A change of mode clears what was pinned. */
		private showMode(action: 'open' | 'highlight') {
			const { icon, label, active } = modeButton(action);
			const kept = selecting.afterMode(this.selection, this.highlighting, active);
			if (kept !== this.selection) this.select(kept);
			this.highlighting = active;
			setIcon(this.mode, icon);
			setTooltip(this.mode, label);
			this.mode.setAttribute('aria-label', label);
			this.mode.setAttribute('aria-pressed', String(active));
			this.mode.toggleClass('is-active', active);
		}

		private fitView() {
			this.renderer?.fit(this.duration(CAMERA_MS));
			// Node sizes may have a way to go after a drag.
			this.loop.start();
		}

		/** 0 for readers who ask for less motion. */
		private duration(ms: number): number {
			return this.root.win.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
		}

		private now(): number {
			return this.root.win.performance.now();
		}

		private readPalette(): Palette {
			const style = (name: string) => getComputedStyle(this.swatches[name]!);
			const palette = { font: style('text').fontFamily } as Palette;
			for (const name of SWATCHES) {
				palette[name] = normaliseColour(style(name).color, FALLBACKS[name], this.paint);
			}
			// Theme colours meant for text or fills can be too faint for small circles.
			for (const name of PALETTE) palette[name] = readable(palette[name], palette.background);
			this.palette = palette;
			return palette;
		}

		private restyle() {
			(this.renderer ?? this.warmed)?.setTheme(this.readPalette());
			// Its dots are of these colours too.
			this.showLegend(this.colours.legend);
		}
	};
}
