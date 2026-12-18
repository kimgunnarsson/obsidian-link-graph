/**
 * Which nodes and edges are part of what is hovered or pinned, as a bit for each
 * of the few things that can be on their way in or out at once. The fading itself
 * is then a matter of their weights alone, which the shaders are given, and no
 * node or edge has to be looked at again while it runs.
 */
import type { Stance } from './motion';

/** What one thing lights up. */
export interface Lit {
	focus: Set<string>;
	nodes: Set<string>;
	edges: Set<string>;
	/** Its links keep their own colours rather than taking the accent. */
	keep?: boolean;
}

export interface Layer {
	key: string;
	weight: number;
	lit: Lit;
	/** What is hovered or pinned now, which must have a slot. */
	reserved?: boolean;
}

/**
 * As many can be told apart. Beyond that the faintest goes without: it is no
 * longer lit, and only adds to the fading of the rest.
 */
export const SLOTS = 8;

/** A node's bits are its membership, and from here up whether it is the focus. */
export const FOCUS = SLOTS;

export class Slots {
	private taken: ({ key: string; lit: Lit } | null)[] = new Array<null>(SLOTS).fill(null);
	readonly weights = new Float32Array(SLOTS);
	/** The weights of those whose links take the accent. */
	readonly accents = new Float32Array(SLOTS);
	/** All the weights together, which fades what is part of none. */
	all = 0;
	nodes = new Map<string, number>();
	edges = new Map<string, number>();

	/** Takes in the layers as they are now. Gives what changed bits, or null. */
	update(layers: Layer[]): { nodes: string[]; edges: string[] } | null {
		const wanted = new Map(layers.map((layer) => [layer.key, layer]));
		let changed = false;
		this.taken.forEach((slot, i) => {
			if (slot && wanted.get(slot.key)?.lit !== slot.lit) {
				this.taken[i] = null;
				changed = true;
			}
		});
		const held = new Set(this.taken.map((slot) => slot?.key));
		const newcomers = layers
			.filter(({ key }) => !held.has(key))
			.sort((a, b) => Number(!!b.reserved) - Number(!!a.reserved) || b.weight - a.weight);
		for (const { key, lit, weight, reserved } of newcomers) {
			let slot = this.taken.indexOf(null);
			if (slot < 0) {
				// The weakest of those that may go makes way, for a stronger one or for
				// what must be shown, however faint it still is.
				let weakest = Infinity;
				this.taken.forEach((other, i) => {
					const layer = wanted.get(other!.key)!;
					if (!layer.reserved && layer.weight < weakest) [slot, weakest] = [i, layer.weight];
				});
				if (slot < 0 || (!reserved && weight <= weakest)) continue;
			}
			this.taken[slot] = { key, lit };
			changed = true;
		}
		this.all = layers.reduce((sum, layer) => sum + layer.weight, 0);
		this.weights.fill(0);
		this.accents.fill(0);
		this.taken.forEach((slot, i) => {
			if (!slot) return;
			this.weights[i] = wanted.get(slot.key)!.weight;
			if (!slot.lit.keep) this.accents[i] = this.weights[i]!;
		});
		if (!changed) return null;

		const nodes = new Map<string, number>();
		const edges = new Map<string, number>();
		const add = (to: Map<string, number>, keys: Set<string>, bit: number) => {
			for (const key of keys) to.set(key, (to.get(key) ?? 0) | (1 << bit));
		};
		this.taken.forEach((slot, i) => {
			if (!slot) return;
			add(nodes, slot.lit.nodes, i);
			add(nodes, slot.lit.focus, FOCUS + i);
			add(edges, slot.lit.edges, i);
		});
		const differ = (was: Map<string, number>, now: Map<string, number>) =>
			[...new Set([...was.keys(), ...now.keys()])].filter((key) => was.get(key) !== now.get(key));
		const result = { nodes: differ(this.nodes, nodes), edges: differ(this.edges, edges) };
		this.nodes = nodes;
		this.edges = edges;
		return result;
	}

	/** Forgets everything, as for a new graph. */
	reset(): void {
		this.taken.fill(null);
		this.weights.fill(0);
		this.accents.fill(0);
		this.all = 0;
		this.nodes.clear();
		this.edges.clear();
	}

	/** Whether a node or edge with these bits is part of anything. */
	static member(bits: number): boolean {
		return (bits & ((1 << SLOTS) - 1)) !== 0;
	}

	/** How something with these bits stands. The shaders work this out the same way. */
	stance(bits: number): Stance {
		let focus = 0;
		let member = 0;
		for (let i = 0; i < SLOTS; i++) {
			if (bits & (1 << i)) member += this.weights[i]!;
			if (bits & (1 << (FOCUS + i))) focus += this.weights[i]!;
		}
		member = Math.min(member, 1);
		return { focus: Math.min(focus, 1), member, faded: Math.min(this.all, 1) - member };
	}
}
