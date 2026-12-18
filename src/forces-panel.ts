/** The floating "Forces" panel and the button that opens it. */
import { setIcon, setTooltip, SliderComponent } from 'obsidian';
import { DEFAULT_FORCES, ForceKey, Forces, SLIDERS } from './forces';

/** So that each open view's button names its own panel. */
let panels = 0;

export class ForcesPanel {
	readonly button: HTMLButtonElement;
	private readonly panel: HTMLElement;
	private readonly rows = new Map<ForceKey, { slider: SliderComponent; value: HTMLElement }>();
	private forces: Forces = DEFAULT_FORCES;
	/** Setting a slider from here must not count as the user moving it. */
	private showing = false;
	private unlisten: () => void;

	constructor(
		private root: HTMLElement,
		controls: HTMLElement,
		private changed: (forces: Forces) => void,
		private closed: () => void,
	) {
		this.button = controls.createEl('button', {
			cls: 'link-graph-forces-button',
			attr: { type: 'button', 'aria-label': 'Forces', 'aria-expanded': 'false' },
		});
		setIcon(this.button, 'sliders-horizontal');
		setTooltip(this.button, 'Forces');

		const id = `link-graph-forces-${++panels}`;
		this.button.setAttribute('aria-controls', id);
		this.panel = root.createDiv({
			cls: 'link-graph-forces',
			attr: { id, role: 'group', 'aria-label': 'Forces' },
		});
		this.panel.hide();
		for (const { key, name, min, max, step } of SLIDERS) {
			const row = this.panel.createDiv({ cls: 'link-graph-forces-row' });
			const heading = row.createDiv({ cls: 'link-graph-forces-heading' });
			heading.createSpan({ text: name });
			const value = heading.createSpan({ cls: 'link-graph-forces-value' });
			const slider = new SliderComponent(row)
				.setLimits(min, max, step)
				.setInstant(true)
				.onChange((next) => {
					if (!this.showing) this.change({ ...this.forces, [key]: next });
				});
			slider.sliderEl.setAttribute('aria-label', name);
			this.rows.set(key, { slider, value });
		}
		const reset = this.panel.createEl('button', {
			text: 'Reset to defaults',
			attr: { type: 'button' },
		});
		const press = () => this.toggle();
		const restore = () => {
			this.change({ ...DEFAULT_FORCES });
			this.show(this.forces);
		};
		this.button.addEventListener('click', press);
		reset.addEventListener('click', restore);
		// A press anywhere else closes it.
		const outside = (event: Event) => {
			const at = event.target as Node;
			if (!this.panel.contains(at) && !this.button.contains(at)) this.close();
		};
		const doc = root.doc;
		doc.addEventListener('pointerdown', outside, { capture: true });
		this.unlisten = () => {
			doc.removeEventListener('pointerdown', outside, { capture: true });
			this.button.removeEventListener('click', press);
			reset.removeEventListener('click', restore);
		};
	}

	get isOpen(): boolean {
		return this.button.getAttribute('aria-expanded') === 'true';
	}

	/** Sets the sliders and readouts, without reporting a change. */
	show(forces: Forces): void {
		this.forces = forces;
		this.showing = true;
		for (const { key, digits } of SLIDERS) {
			const { slider, value } = this.rows.get(key)!;
			slider.setValue(forces[key]);
			value.setText(forces[key].toFixed(digits));
		}
		this.showing = false;
	}

	close(): void {
		if (!this.isOpen) return;
		// The focus would be lost with what is hidden.
		if (this.panel.contains(this.root.doc.activeElement)) this.button.focus();
		this.button.setAttribute('aria-expanded', 'false');
		this.panel.hide();
		this.closed();
	}

	destroy(): void {
		this.unlisten();
	}

	private toggle(): void {
		if (this.isOpen) return this.close();
		this.show(this.forces);
		this.button.setAttribute('aria-expanded', 'true');
		this.panel.show();
	}

	private change(forces: Forces): void {
		this.forces = forces;
		for (const { key, digits } of SLIDERS) {
			this.rows.get(key)!.value.setText(forces[key].toFixed(digits));
		}
		this.changed(forces);
	}
}
