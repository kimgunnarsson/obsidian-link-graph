/** Whether the view a base leaf is showing, per its parsed `.base` file, has this type. */
export function showsViewType(base: unknown, viewName: unknown, type: string): boolean {
	const views = (base as { views?: unknown } | null)?.views;
	if (!Array.isArray(views)) return false;
	const list = views as ({ name?: unknown; type?: unknown } | null)[];
	// A leaf that names no view shows the first one.
	const view = list.find((v) => v?.name === viewName) ?? list[0];
	return view?.type === type;
}
