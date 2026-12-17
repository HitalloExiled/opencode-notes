// Notes GUI — pure, framework-agnostic filter/display logic (CommonJS port of
// src/gui/filters.ts). These functions carry every bit of the "which notes show"
// and "what does a combo display" decision, so the reactive body only wires the
// current state through here — deselecting an option or flipping a chip
// re-filters with no refetch.

/**
 * Split a note's space-separated tag string into a deduplicated, order-stable
 * list of tags. `undefined`/empty input yields `[]`.
 * @param {{ tags?: string }} note
 * @returns {string[]}
 */
function tagsOf(note) {
    const raw = (note.tags ?? "").trim();
    if (!raw) return [];
    return [...new Set(raw.split(/\s+/).filter(Boolean))];
}

/**
 * Apply the reactive note filters to an already-fetched, *unfiltered* result.
 * @param {any[]} res
 * @param {{ scope: string[], tag: string[], category: string[], showRetracted: boolean, projectOnly: boolean, projectPath: string, pinnedOnly?: boolean }} f
 * @returns {any[]}
 */
function applyFilters(res, f) {
    const { scope, tag, category, showRetracted, projectOnly, projectPath, pinnedOnly } = f;
    let out = res;
    out = out.filter((n) => (showRetracted ? n.retractedAt !== undefined : n.retractedAt === undefined));
    // Multi-project: a note belongs to the current project when *any* of its
    // project paths equals the path.
    if (projectOnly) out = out.filter((n) => n.scope === "project" && n.projects.includes(projectPath));
    if (pinnedOnly) out = out.filter((n) => n.pinned);
    if (scope.length) out = out.filter((n) => scope.some((s) => noteMatchesScope(n, s)));
    if (tag.length) out = out.filter((n) => tagsOf(n).some((t) => tag.includes(t)));
    if (category.length) out = out.filter((n) => category.includes(n.category ?? ""));
    return out;
}

/**
 * Display order. With `byProject` (the global overlay) notes are sorted by
 * project label (notes without a project go last), pinned first inside each
 * project, newest first. Without it (the panel) it is pinned first, newest first.
 */
function orderNotes(notes, label, options) {
    const byProject = options && options.byProject;
    const projectOf = (note) => (byProject && note.scope === "project" ? note.projects[0] ?? "" : "");
    return [...notes].sort((a, b) => {
        if (byProject) {
            const pa = projectOf(a);
            const pb = projectOf(b);
            if (pa !== pb) {
                if (!pa) return 1;
                if (!pb) return -1;
                const byLabel = label(pa).localeCompare(label(pb));
                if (byLabel !== 0) return byLabel;
            }
        }
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.timestamp.localeCompare(a.timestamp);
    });
}

/**
 * The section an item opens: the project (or "others") plus whether it is the
 * pinned slice. The renderer shows a header whenever this key changes between
 * two consecutive items.
 */
function sectionKeyOf(note, options) {
    const pinned = note.pinned ? "pinned" : "notes";
    if (!options || !options.byProject) return pinned;
    const project = note.scope === "project" ? note.projects[0] ?? "others" : "others";
    return `${project}\u0000${pinned}`;
}

/**
 * Short project name for a section header: the basename, disambiguated with
 * the parent folder when two paths share it.
 */
function projectLabel(path, paths) {
    const parts = path.split("/").filter(Boolean);
    const base = parts.at(-1) ?? path;
    const sameBase = (paths ?? []).filter(
        (item) => (item.split("/").filter(Boolean).at(-1) ?? item) === base
    );
    if (sameBase.length <= 1) return base;
    const parent = parts.at(-2);
    return parent ? `${parent}/${base}` : base;
}

/**
 * The filter keys a note belongs to, one per project for a project-scoped note
 * (falling back to "project" when the set is empty); a non-project note has a
 * single key (its scope type).
 */
function scopeKeysOf(note) {
    const s = note.scope;
    if (s === "project") return note.projects.length ? note.projects : ["project"];
    return [s ?? "all"];
}

/**
 * The options of the scope combo: the type keys first (global, machine, and
 * `project` when a project note has no paths), then the project paths in
 * alphabetical order.
 */
function scopeOptionsOf(notes) {
    const projects = [
        ...new Set(notes.filter((note) => note.scope === "project").flatMap((note) => note.projects)),
    ].sort((a, b) => a.localeCompare(b));
    const needsFallback = notes.some((note) => note.scope === "project" && note.projects.length === 0);
    return ["all", "machine", ...(needsFallback ? ["project"] : []), ...projects];
}

/**
 * Does a note match a single scope *option*? True when the option is any of the
 * note's keys — this is what makes a multi-project note show up under *each* of
 * its projects in the scope filter.
 */
function noteMatchesScope(note, opt) {
    return scopeKeysOf(note).includes(opt);
}

/** Structural equality for two string arrays (order-sensitive). */
function arraysSame(a, b) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Drop any selection value that no longer exists in the note set, so a deleted
 * note can't leave a phantom filter. Returns the *same* array reference when
 * nothing changed — critical where writing back an unchanged selection would
 * re-trigger the self-healing effect and loop.
 */
function pruneSelection(selection, exists) {
    const next = selection.filter(exists);
    return arraysSame(selection, next) ? selection : next;
}

/**
 * Compact text shown on a combo button when it has a selection.
 *  - empty -> the placeholder
 *  - one value -> that value
 *  - two -> "a, b"
 *  - more -> "a, b +N" (N = values beyond the first two)
 */
function displayOf(values, placeholder) {
    const n = values.length;
    if (n === 0) return placeholder;
    const firstTwo = values.slice(0, 2).join(", ");
    if (n <= 2) return firstTwo;
    return `${firstTwo} +${n - 2}`;
}

/**
 * Narrow a combo's option list by a free-text search term (case-insensitive
 * substring). An empty/whitespace-only term returns every option unchanged
 * (same reference, so no re-render work). Order is preserved.
 */
function filterByQuery(options, q) {
    const term = q.trim().toLowerCase();
    if (!term) return options;
    return options.filter((o) => o.toLowerCase().includes(term));
}

module.exports = {
    tagsOf,
    applyFilters,
    orderNotes,
    sectionKeyOf,
    projectLabel,
    scopeKeysOf,
    scopeOptionsOf,
    noteMatchesScope,
    arraysSame,
    pruneSelection,
    displayOf,
    filterByQuery,
};