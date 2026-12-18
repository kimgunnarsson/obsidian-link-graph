/**
 * Everything that touches sigma. The view talks to `Renderer` only, so another
 * version of sigma, or another library, is a change to this file.
 */
import type { DirectedGraph } from 'graphology';
import { ARROW_DEVICE_PX, EDGE_DEVICE_PX, edgeWidth, Look } from './graph-style';
import { FOCUS, Layer, Slots } from './highlight';
import {
	hitLabel,
	labelGeometry,
	MEASURE_SIZE,
	Rect,
	screenSize,
	textWidths,
} from './label-hit';
import {
	Approach,
	coreScale,
	Extent,
	Framing,
	FADED_VISIBILITY,
	HOVER_TAU_MS,
	LABEL_PLACEMENT,
	labelAlpha,
	paneScale,
	parseColour,
} from './motion';
import { Clicks } from './selection';
import type { Point } from './layout';

export interface Theme {
	text: string;
	font: string;
	line: string;
	focused: string;
	background: string;
}

/** What is lit, and how brightly the arrows show: asked for on every frame. */
export interface Lighting {
	layers: Layer[];
	arrows: number;
	/** False for readers who ask for less motion. */
	moves: boolean;
}

export interface RendererOptions {
	theme: Theme;
	/** Durations in milliseconds, 0 for no motion. */
	zoomMs: number;
	hoverMs: number;
	/** A node's look when nothing is hovered; `opacity` is how much of it is there. */
	node(key: string, attributes: Record<string, unknown>): Look;
	lighting(): Lighting;
	/** A link's own colour, if it has one. */
	edge(key: string, attributes: Record<string, unknown>): string | undefined;
	/** The graphics context went and has not come back; the pane is blank. */
	contextLost(): void;
	/** The camera moved. */
	zoomed(): void;
	now(): number;
	/** Pointing at a node or at its label; a press or a click on either is the same. */
	enterNode(key: string): void;
	leaveNode(): void;
	/** A press, on a node or (null) on the background. */
	press(key: string | null, at: Point): void;
	/** A move of the pointer. `keepCamera` stops it panning; call it while dragging. */
	move(at: Point, keepCamera: () => void): void;
	release(): void;
	/** `count` is how many clicks on this node came in quick succession. */
	click(key: string, event: MouseEvent | TouchEvent, count: number): void;
	/** A click on neither a node nor a label. */
	clickEmpty(): void;
	/** Whether a double-click on a node zooms, rather than leaving it to the clicks. */
	zoomsOnNode(): boolean;
}

export interface Renderer {
	/** `tau` eases node sizes to what suits the new graph; 0 is at once. */
	/** `follow` is `startFollow`, in time for the one full draw this makes. */
	setGraph(graph: DirectedGraph, tau: number, follow?: boolean): void;
	configure(options: { arrows: boolean }): void;
	setTheme(theme: Theme): void;
	/** Draws again, asking for every node's and edge's look. */
	refresh(): void;
	/** As `refresh`, with the next frame. */
	restyle(): void;
	/** Draws again with what is lit now, which costs next to nothing. */
	highlight(): void;
	resize(): void;
	/** A slight zoom as the first picture appears. */
	zoomIn(ms: number): void;
	/** Stops the framing following the nodes, so that one can be dragged outwards. */
	holdFrame(): void;
	releaseFrame(): void;
	/**
	 * Keeps the graph framed as it spreads, until the camera is panned or zoomed, or
	 * the framing is held or released.
	 */
	startFollow(): void;
	/**
	 * Moves that framing on. `settled` says the graph has come to rest, and `snap`
	 * jumps rather than eases. Returns whether it has further to go.
	 */
	follow(settled: boolean, snap?: boolean): boolean;
	/** Frames the whole graph. */
	fit(ms: number): void;
	/** The zoom as the core graph would name it. */
	scale(): number;
	/** Reads the scale of the fitted view again, after the layout or size changed. */
	measure(tau: number): void;
	/** Whether node sizes are still on their way. */
	easing(): boolean;
	/** From a place in the container to graph coordinates. */
	toGraph(at: Point): Point;
	kill(): void;
}

/** Shown in place of the graph, so it is written for the reader. */
export class NoWebGL2 extends Error {
	constructor() {
		super("This graph view needs WebGL2, which this device doesn't support.");
	}
}

let webgl2: boolean | null = null;

/** Asked once: every context counts towards the few a browser keeps alive. */
export function supportsWebGL2(): boolean {
	if (webgl2 === null) {
		const gl =
			typeof WebGL2RenderingContext === 'undefined'
				? null
				: createEl('canvas').getContext('webgl2');
		webgl2 = gl !== null;
		gl?.getExtension('WEBGL_lose_context')?.loseContext();
	}
	return webgl2;
}

/**
 * sigma reads `WebGL2RenderingContext` as soon as it is evaluated, so it is only
 * required when a graph is first drawn. esbuild then wraps it in a lazy initialiser.
 */
function loadSigma() {
	if (!supportsWebGL2()) throw new NoWebGL2();
	// A function-scoped require, not a static import, so nothing is evaluated at load.
	return require('./sigma-parts') as typeof import('./sigma-parts');
}

/** sigma measures an arrowhead in half widths of its line. */
const ARROW = {
	lengthRatio: ARROW_DEVICE_PX.length / (EDGE_DEVICE_PX / 2),
	widthRatio: ARROW_DEVICE_PX.width / (EDGE_DEVICE_PX / 2),
	margin: 0,
};

/** What the shaders are given each time they draw. */
interface Uniforms {
	slots: Slots;
	arrows: number;
	line: number[];
	focused: number[];
	background: number[];
	text: number[];
}

const FADE = (1 - FADED_VISIBILITY).toFixed(3);

/** No colour of its own: the shader goes by the alpha. */
const NO_TINT = 'rgba(0, 0, 0, 0)';

/** `member` and `focus` of an item's bits, as `Slots.stance` has them. */
export const STANCE = `
float lit_share(float bits, int from) {
	int set = int(bits + 0.5) >> from;
	vec4 low = vec4(float(set & 1), float(set >> 1 & 1), float(set >> 2 & 1), float(set >> 3 & 1));
	vec4 high = vec4(float(set >> 4 & 1), float(set >> 5 & 1), float(set >> 6 & 1), float(set >> 7 & 1));
	return min(dot(low, u_weights0) + dot(high, u_weights1), 1.0);
}`;

/**
 * A link's colour. Lit, it takes on the accent where `accent` says so; where it
 * keeps its own, a plain one brightens to the text colour instead.
 */
export const LINE_COLOUR = `
	vec4 plain = u_line + (u_text - u_line) * max(member - accent, 0.0);
	vec4 line = mix(tinted ? v_tint : plain, u_focused, accent);`;

/**
 * A layer's uniforms, read each time its program draws. Sigma sets these itself
 * once the program is in use, which its edge program's own hooks come too early for.
 */
function uniforms(uniform: Uniforms, names: ('line' | 'focused' | 'background' | 'text')[]) {
	const four = (name: string, value: () => ArrayLike<number>) => ({
		name,
		type: 'vec4' as const,
		get value() {
			return value() as [number, number, number, number];
		},
	});
	const one = (name: string, value: () => number) => ({
		name,
		type: 'float' as const,
		get value() {
			return value();
		},
	});
	return [
		four('u_weights0', () => uniform.slots.weights.subarray(0, 4)),
		four('u_weights1', () => uniform.slots.weights.subarray(4)),
		four('u_accents0', () => uniform.slots.accents.subarray(0, 4)),
		four('u_accents1', () => uniform.slots.accents.subarray(4)),
		one('u_all', () => Math.min(uniform.slots.all, 1)),
		one('u_arrows', () => uniform.arrows),
		...names.map((name) => four(`u_${name}`, () => uniform[name])),
	];
}

const litAttribute = () => ({
	name: 'lit',
	size: 1 as const,
	type: WebGL2RenderingContext.FLOAT,
	source: 'lit',
});

/** Discs that take on the accent, or fade into the background, as they are lit. */
function nodePrimitives(
	{ layerFill, sdfCircle }: typeof import('./sigma-parts'),
	uniform: Uniforms,
) {
	const layer = {
		name: 'lit',
		uniforms: uniforms(uniform, ['focused', 'background']),
		attributes: [...layerFill().attributes, litAttribute()],
		// Sigma hands a node layer its attributes, then its uniforms.
		glsl: `${STANCE}
vec4 layer_lit(vec4 colour, float bits, vec4 w0, vec4 w1, vec4 a0, vec4 a1, float all_, float arrows, vec4 focused, vec4 background) {
	float member = lit_share(bits, 0);
	vec3 rgb = mix(colour.rgb, u_focused.rgb, lit_share(bits, ${FOCUS}));
	return vec4(mix(rgb, u_background.rgb, ${FADE} * (u_all - member)), colour.a);
}`,
	};
	return { shapes: [sdfCircle()], layers: [layer] };
}

/** Straight lines, with arrowheads that have a colour, and an opacity, of their own. */
function edgePrimitives(
	{ extremityArrow, pathLine }: typeof import('./sigma-parts'),
	uniform: Uniforms,
) {
	const layer = {
		name: 'lit',
		uniforms: uniforms(uniform, ['line', 'focused', 'text']),
		attributes: [
			litAttribute(),
			{
				name: 'tint',
				size: 4 as const,
				type: WebGL2RenderingContext.UNSIGNED_BYTE,
				normalized: true,
				source: 'tint',
			},
		],
		glsl: `${STANCE}
vec4 layer_lit(EdgeContext ctx) {
	float member = lit_share(v_lit, 0);
	float left = 1.0 - ${FADE} * (u_all - member);
	// Below 0 when arrows are off, and the whole line is one colour.
	bool head = u_arrows >= 0.0 && ctx.distanceToTarget < ${ARROW.lengthRatio.toFixed(3)} * ctx.thickness;
	bool tinted = v_tint.a > 0.0;
	// As lit_share, over those alone whose links take the accent.
	int set = int(v_lit + 0.5);
	vec4 low = vec4(float(set & 1), float(set >> 1 & 1), float(set >> 2 & 1), float(set >> 3 & 1));
	vec4 high = vec4(float(set >> 4 & 1), float(set >> 5 & 1), float(set >> 6 & 1), float(set >> 7 & 1));
	float accent = min(dot(low, u_accents0) + dot(high, u_accents1), 1.0);
	${LINE_COLOUR}
	// A coloured link's head is of its colour, at twice the strength of a plain one.
	if (head) return tinted
		? vec4(line.rgb, min(u_arrows * 2.0, 1.0) * left)
		: vec4(u_text.rgb, u_text.a * u_arrows * left);
	return vec4(line.rgb, line.a * left);
}`,
	};
	return {
		paths: [pathLine()],
		extremities: [extremityArrow(ARROW)],
		layers: [layer],
	};
}

/** How long a lost context is given to come back. */
const RESTORE_MS = 3000;

/** The margins beyond the pane within which a node's label is still drawn. */
const LABEL_REACH = { x: 150, y: 50 };

export function createRenderer(
	container: HTMLElement,
	graph: DirectedGraph,
	options: RendererOptions,
): Renderer {
	const rendering = loadSigma();
	const { Sigma } = rendering;
	// That of the window the graph is in, which a pop-out has of its own.
	const screenRatio = () => container.ownerDocument.defaultView?.devicePixelRatio || 1;
	let pixelRatio = screenRatio();
	let theme = options.theme;
	let arrows = false;
	const slots = new Slots();
	const rgba = (colour: string) => {
		const [r, g, b, alpha] = parseColour(colour) ?? [0, 0, 0, 1];
		return [r / 255, g / 255, b / 255, alpha];
	};
	const uniform: Uniforms = { slots, arrows: -1, line: [], focused: [], background: [], text: [] };
	const paint = () => {
		uniform.line = rgba(theme.line);
		uniform.focused = rgba(theme.focused);
		uniform.background = rgba(theme.background);
		uniform.text = rgba(theme.text);
	};
	paint();
	let moves = true;
	/** Takes in what is lit now. Gives the nodes and edges whose bits changed. */
	const light = () => {
		const lighting = options.lighting();
		moves = lighting.moves;
		uniform.arrows = arrows ? lighting.arrows : -1;
		return slots.update(lighting.layers);
	};
	/** Core's scale in the fitted view; node sizes follow it. */
	const fitted = new Approach(1);
	const fontOf = (size: number) => `normal ${size}px ${theme.font}`;
	/** What a node's label is drawn by, kept as the node is styled. */
	type Labelled = {
		/** The node's size for sigma, and in core units. */
		size: number;
		baseSize: number;
		/** How much of it is there. */
		share: number;
	};
	// Not asked of sigma, which hands out a copy each time: too slow on every frame.
	const styled = new Map<string, Labelled>();
	/** A label's place and opacity, for a node drawn at `x`, `y` with `radius`. */
	const placed = (key: string, data: Labelled, at: Point, radius: number, width: number) => {
		const { focus, faded } = slots.stance(slots.nodes.get(key) ?? 0);
		const node = { x: at.x, y: at.y, radius, size: data.baseSize };
		const lift = moves ? focus : 0;
		const label = labelGeometry(node, pixelRatio, width, lift, LABEL_PLACEMENT);
		const share = data.share * (1 - (1 - FADED_VISIBILITY) * faded);
		return { ...label, alpha: labelAlpha(label.scale, focus, share) };
	};
	const sigma = new Sigma(graph, container, {
		settings: {
			// A base in a background tab has no size yet.
			allowInvalidContainer: true,
			// Node sizes are in pixels, whatever the positions span.
			itemSizesReference: 'screen',
			// Edges are given next to no size, so this, the least sigma draws, is
			// their width at every zoom. Its default, 1.7, is no hairline.
			minEdgeThickness: edgeWidth(pixelRatio),
			// sigma's labels cannot slide one at a time, so they are drawn below.
			renderLabels: false,
			doubleClickZoomingDuration: options.zoomMs,
			zoomDuration: options.hoverMs,
			inertiaDuration: options.hoverMs,
		},
		primitives: {
			nodes: nodePrimitives(rendering, uniform),
			edges: edgePrimitives(rendering, uniform),
		},
		// Given in full, so that none of sigma's hover styling applies.
		styles: {
			nodes: {
				x: { attribute: 'x' },
				y: { attribute: 'y' },
				label: { attribute: 'label' },
			},
			edges: { size: 0.001 },
		},
		nodeReducer: (key, _, attributes) => {
			const look = options.node(key, attributes);
			const { size: baseSize } = attributes as { size: number };
			const size = screenSize(baseSize, fitted.value(options.now()), pixelRatio);
			styled.set(key, { size, baseSize, share: look.opacity ?? 1 });
			const lit = slots.nodes.get(key) ?? 0;
			return { color: look.colour, zIndex: Slots.member(lit) ? 1 : 0, size, lit };
		},
		edgeReducer: (key, _, attributes) => {
			const lit = slots.edges.get(key) ?? 0;
			const tint = options.edge(key, attributes);
			// What is lit goes over the rest, and a coloured link over a plain one.
			const zIndex = (Slots.member(lit) ? 2 : 0) + (tint ? 1 : 0);
			return { head: arrows ? 'arrow' : 'none', zIndex, lit, tint: tint ?? NO_TINT };
		},
	});

	const camera = sigma.getCamera();
	/** Set while the framing follows the graph. */
	let framing: Framing | null = null;
	camera.on('updated', () => {
		// Ours moves the frame, never the camera, so this is someone's own doing.
		framing = null;
		options.zoomed();
	});

	const ruler = createEl('canvas').getContext('2d');
	const textWidth = textWidths((text, font) => {
		if (!ruler) return 0;
		ruler.font = font;
		return ruler.measureText(text).width;
	});

	// The names, on a canvas of their own over the graph.
	const names = sigma.createCanvas('names', { afterLayer: 'stage' });
	const pen = names.getContext('2d');
	sigma.resize(true);
	/** The nodes whose names are on screen, in drawing order. */
	let shown: string[] = [];
	/** Where a node's name goes, or nothing if it cannot be seen. */
	const nameOf = (key: string, node: Labelled, width: () => number) => {
		const radius = sigma.scaleSize(node.size);
		// In CSS pixels, as pointer positions are; the canvas handles the screen's.
		const centre = () =>
			sigma.graphToViewport(sigma.getGraph().getNodeAttributes(key) as Point);
		// The fade goes by size alone, so most of a large graph is done with here.
		const unplaced = placed(key, node, { x: 0, y: 0 }, radius, 0);
		if (unplaced.alpha <= 0) return null;
		const at = centre();
		return { at, radius, label: placed(key, node, at, radius, width()) };
	};
	// A frame in which nothing of this changed leaves the names as they are.
	let version = 0;
	let drawn = '';
	const changed = () => void version++;
	sigma.on('afterProcess', changed);
	sigma.on('resize', changed);
	const drawNames = () => {
		const { width, height } = sigma.getDimensions();
		const { x, y, ratio, angle } = camera.getState();
		const view = [version, x, y, ratio, angle, width, height, pixelRatio];
		const lit = [moves, slots.all, ...slots.weights];
		const next = `${view.join()} ${lit.join()}`;
		if (next === drawn) return;
		drawn = next;
		const wide = Math.round(width * pixelRatio);
		const high = Math.round(height * pixelRatio);
		if (names.width !== wide || names.height !== high) {
			names.width = wide;
			names.height = high;
		}
		shown = [];
		if (!pen) return;
		pen.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
		pen.clearRect(0, 0, width, height);
		pen.fillStyle = theme.text;
		pen.textBaseline = 'top';
		const raised: [string, Labelled][] = [];
		const draw = (key: string, node: Labelled) => {
			const name = nameOf(key, node, () => 0);
			const text = sigma.getGraph().getNodeAttribute(key, 'label') as string;
			if (!name || !text) return;
			const { at, radius, label } = name;
			const x = LABEL_REACH.x + radius;
			const y = LABEL_REACH.y + radius;
			if (at.x < -x || at.x > width + x || at.y < -y || at.y > height + y) return;
			pen.globalAlpha = label.alpha;
			pen.font = fontOf(label.fontSize);
			pen.textAlign = label.align;
			pen.fillText(text, label.x, label.y);
			shown.push(key);
		};
		sigma.getGraph().forEachNode((key) => {
			const node = styled.get(key);
			if (!node) return;
			// What is hovered or pinned goes over the rest.
			if (Slots.member(slots.nodes.get(key) ?? 0)) raised.push([key, node]);
			else draw(key, node);
		});
		for (const node of raised) draw(...node);
		pen.globalAlpha = 1;
	};
	sigma.on('afterRender', drawNames);

	const fittedScale = () => {
		// One node alone spans nothing to measure by.
		if (sigma.getGraph().order < 2) return 1;
		const from = sigma.graphToViewport({ x: 0, y: 0 });
		const to = sigma.graphToViewport({ x: 100, y: 0 });
		const perUnit =
			(Math.hypot(to.x - from.x, to.y - from.y) / 100) * camera.getState().ratio;
		return coreScale(perUnit, pixelRatio);
	};
	const measure = (tau: number) => {
		const { width, height } = sigma.getDimensions();
		// With no size there is nothing to read; the next resize will.
		const goal = paneScale(width, height, sigma.getSetting('stagePadding'), fittedScale);
		if (goal === null) return;
		fitted.to(goal, options.now(), tau);
		// Several of these come together as the graph is first drawn; this way they
		// draw once, with the next frame.
		sigma.scheduleRefresh();
		options.zoomed();
	};
	measure(0);

	const extent = (of: DirectedGraph = sigma.getGraph()): Extent => {
		const x: [number, number] = [Infinity, -Infinity];
		const y: [number, number] = [Infinity, -Infinity];
		of.forEachNode((_, attributes) => {
			const at = attributes as unknown as Point;
			x[0] = Math.min(x[0], at.x);
			x[1] = Math.max(x[1], at.x);
			y[0] = Math.min(y[0], at.y);
			y[1] = Math.max(y[1], at.y);
		});
		return { x, y };
	};
	/** Frames `next` before sigma first processes it. */
	const startFollow = (next: DirectedGraph) => {
		// A camera already panned or zoomed stays with the reader.
		const { x, y, ratio } = camera.getState();
		if (x !== 0.5 || y !== 0.5 || ratio !== 1) return false;
		framing = new Framing();
		const { width, height } = sigma.getDimensions();
		if (width <= 1 || height <= 1 || next.order < 2) return false;
		const least: [number, number] = [width * pixelRatio, height * pixelRatio];
		sigma.setCustomBBox(framing.step(options.now(), () => extent(next), least).box);
		return true;
	};
	const follow = (settled: boolean, snap = false) => {
		const { width, height } = sigma.getDimensions();
		if (!framing || width <= 1 || height <= 1 || sigma.getGraph().order < 2) return false;
		// No closer than core's scale 1: the seeded positions are a tight knot.
		const least: [number, number] = [width * pixelRatio, height * pixelRatio];
		const step = framing.step(options.now(), () => extent(), settled ? null : least, snap);
		if (step.done) {
			framing = null;
			// As it would have been framed without any of this.
			sigma.setCustomBBox(null);
			sigma.refresh();
			measure(HOVER_TAU_MS);
			return false;
		}
		sigma.setCustomBBox(step.box);
		if (step.aimed) measure(snap ? 0 : HOVER_TAU_MS);
		sigma.scheduleRefresh();
		return true;
	};

	// sigma asks the browser for the context back, which it may never give.
	const stage = sigma.getStageCanvas();
	let lost: number | null = null;
	const restored = () => {
		if (lost !== null) window.clearTimeout(lost);
		lost = null;
	};
	const losing = () => {
		restored();
		lost = window.setTimeout(() => options.contextLost(), RESTORE_MS);
	};
	stage.addEventListener('webglcontextlost', losing);
	stage.addEventListener('webglcontextrestored', restored);

	/** Restyles what has newly been lit or let go, and draws. */
	const highlight = () => {
		const changed = light();
		const graph = sigma.getGraph();
		// Indexed again, as what is lit goes over the rest.
		if (changed) {
			sigma.refresh({
				partialGraph: {
					nodes: changed.nodes.filter((key) => graph.hasNode(key)),
					edges: changed.edges.filter((key) => graph.hasEdge(key)),
				},
			});
		} else {
			// Only the weights have moved, and the shaders have those.
			sigma.refresh({ partialGraph: {}, skipIndexation: true });
		}
	};

	/** The rects of the labels on screen, in drawing order. */
	function* labels(): Generator<[string, Rect]> {
		const font = fontOf(MEASURE_SIZE);
		for (const key of shown) {
			const node = styled.get(key);
			if (!node || !sigma.getGraph().hasNode(key)) continue;
			const text = sigma.getGraph().getNodeAttribute(key, 'label') as string;
			const name = nameOf(key, node, () => textWidth(text, font));
			if (name) yield [key, name.label.rect];
		}
	}

	/** What the pointer is on: a node's circle, or else a label. */
	let circle: string | null = null;
	let over: string | null = null;
	let pointer: Point | null = null;
	const labelAt = (at: Point) => hitLabel(at, labels(), over);
	const point = (key: string | null) => {
		if (key === over) return;
		if (over !== null) options.leaveNode();
		over = key;
		if (key !== null) options.enterNode(key);
	};
	// sigma reads what is under the pointer from the GPU, so these come a frame or
	// so after the move that caused them.
	const under = (node: string | null) => {
		circle = node;
		if (pointer) point(circle ?? labelAt(pointer));
	};
	sigma.on('enterNode', ({ node }) => under(node));
	sigma.on('leaveNode', () => under(null));
	const mouse = sigma.getMouseCaptor();
	mouse.on('mousemove', (event) => {
		pointer = { x: event.x, y: event.y };
		point(circle ?? labelAt(pointer));
	});
	mouse.on('mouseleave', () => {
		pointer = null;
		point(null);
	});

	// sigma takes moves and releases from the main window's document, so in a
	// pop-out window they have to be handed to it.
	const page = container.ownerDocument;
	const forward = {
		pointermove: (event: PointerEvent) => mouse.handleMove(event),
		pointerup: (event: PointerEvent) => mouse.handleUp(event),
	};
	const away = page !== window.document;
	if (away) {
		page.addEventListener('pointermove', forward.pointermove);
		page.addEventListener('pointerup', forward.pointerup);
	}
	// sigma's clicks come from pointer events, which do not count them.
	let count = 0;
	sigma.getMouseLayer().addEventListener('mousedown', (event) => (count = event.detail));

	const press = (key: string | null, at: Point) => {
		options.press(key, { x: at.x, y: at.y });
	};
	sigma.on('downNode', ({ node, event }) => press(node, event));
	sigma.on('downStage', ({ event }) => press(labelAt(event), event));
	const move = (at: Point, event: { preventSigmaDefault(): void }) => {
		options.move(at, () => event.preventSigmaDefault());
	};
	mouse.on('mousemovebody', (event) => {
		// The button came up where sigma could not see it: end its gesture too.
		const original = event.original as MouseEvent;
		if (original.buttons === 0) mouse.handleUp(original);
		move(event, event);
	});
	mouse.on('mouseup', () => options.release());
	const touch = sigma.getTouchCaptor();
	touch.on('touchmove', (event) => {
		const at = event.touches[0];
		if (at && event.touches.length === 1) move(at, event);
	});
	touch.on('touchup', () => options.release());
	const clicks = new Clicks();
	const click = (
		node: string,
		event: MouseEvent | TouchEvent,
		times = 'touches' in event ? 1 : count,
	) => {
		clicks.single(node);
		options.click(node, event, times);
	};
	sigma.on('clickNode', ({ node, event }) => click(node, event.original));
	sigma.on('clickStage', ({ event }) => {
		const node = labelAt(event);
		if (node !== null) return click(node, event.original);
		clicks.single(null);
		options.clickEmpty();
	});
	const doubleClick = (
		node: string | null,
		event: { original: MouseEvent | TouchEvent; preventSigmaDefault(): void },
	) => {
		const other = clicks.double(node);
		// Sigma would zoom as well as open the note.
		if (other || (node !== null && !options.zoomsOnNode())) event.preventSigmaDefault();
		// The browser may count it as the second of two, if the nodes are close.
		if (other) click(node, event.original, 1);
	};
	sigma.on('doubleClickNode', ({ node, event }) => doubleClick(node, event));
	sigma.on('doubleClickStage', ({ event }) => doubleClick(labelAt(event), event));

	return {
		setGraph: (next, tau, following) => {
			if (circle !== null && !next.hasNode(circle)) circle = null;
			if (over !== null && !next.hasNode(over)) point(null);
			// The pane may have changed since this was set up with no graph.
			sigma.resize();
			// What is pinned must be known as the new graph is first styled.
			slots.reset();
			light();
			if (following) startFollow(next);
			sigma.setGraph(next);
			measure(tau);
		},
		configure: (next) => {
			if (next.arrows === arrows) return;
			arrows = next.arrows;
			sigma.scheduleRefresh();
		},
		setTheme: (next) => {
			theme = next;
			paint();
			sigma.refresh();
		},
		refresh: () => {
			light();
			sigma.refresh();
		},
		highlight,
		restyle: () => {
			light();
			sigma.scheduleRefresh();
		},
		scale: () => fitted.value(options.now()) / camera.getState().ratio,
		measure,
		easing: () => !fitted.done(options.now()),
		resize: () => {
			pixelRatio = screenRatio();
			sigma.setSetting('minEdgeThickness', edgeWidth(pixelRatio));
			sigma.resize();
			sigma.refresh();
			measure(0);
		},
		zoomIn: (ms) => {
			if (ms <= 0) return;
			const camera = sigma.getCamera();
			camera.setState({ ratio: 1.15 });
			void camera.animate({ ratio: 1 }, { duration: ms, easing: 'cubicOut' });
		},
		startFollow: () => {
			if (!startFollow(sigma.getGraph())) return;
			sigma.scheduleRefresh();
			measure(0);
		},
		follow,
		holdFrame: () => {
			framing = null;
			if (!sigma.getCustomBBox()) sigma.setCustomBBox(sigma.getBBox());
		},
		releaseFrame: () => {
			framing = null;
			sigma.setCustomBBox(null);
		},
		fit: (ms) => {
			framing = null;
			const camera = sigma.getCamera();
			// Re-framing after a drag jumps, so first put the camera where the picture
			// stays as it is, then glide from there.
			if (sigma.getCustomBBox()) {
				// The conversions below read the last drawing, so make it current.
				sigma.refresh();
				const { width, height } = sigma.getDimensions();
				const centre = sigma.viewportToGraph({ x: width / 2, y: height / 2 });
				const side = sigma.viewportToGraph({ x: width, y: height / 2 });
				const span = () => {
					const a = sigma.graphToViewport(centre);
					const b = sigma.graphToViewport(side);
					return Math.hypot(a.x - b.x, a.y - b.y);
				};
				const before = span();
				sigma.setCustomBBox(null);
				sigma.refresh();
				const at = sigma.viewportToFramedGraph(sigma.graphToViewport(centre));
				const ratio = camera.getState().ratio * (span() / before);
				camera.setState({ x: at.x, y: at.y, ratio });
				measure(ms > 0 ? HOVER_TAU_MS : 0);
			}
			const home = { x: 0.5, y: 0.5, ratio: 1, angle: 0 };
			if (ms > 0) void camera.animate(home, { duration: ms, easing: 'cubicInOut' });
			else camera.setState(home);
		},
		toGraph: (at) => sigma.viewportToGraph(at),
		kill: () => {
			// Killing loses the context, on purpose.
			stage.removeEventListener('webglcontextlost', losing);
			stage.removeEventListener('webglcontextrestored', restored);
			restored();
			if (away) {
				page.removeEventListener('pointermove', forward.pointermove);
				page.removeEventListener('pointerup', forward.pointerup);
			}
			sigma.kill();
		},
	};
}
