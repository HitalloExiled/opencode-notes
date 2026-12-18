// The notes UI body, shared by the side panel (scoped to the routed project)
// and the global overlay (every project, grouped by project). One implementation
// owns load, filters, cards, actions and the grouped listing; the surfaces only
// decide the mode and the data origin. Psychoscript port of src/gui/view.tsx.
//
// Reactivity model: mutable state lives in closures; signals (`bump`, `listSig`,
// `filterSig`, `selSig`) fire to redraw; render is synchronous and reads the
// state through `view.Memo`. Async work (RPC) runs in handlers/tasks and fires
// the signals when it lands.

const ui = require("@opencode/ui");

const {
    tagsOf,
    applyFilters,
    orderNotes,
    sectionKeyOf,
    projectLabel,
    scopeOptionsOf,
    noteMatchesScope,
    pruneSelection,
    displayOf,
    filterByQuery,
} = require("./filters");
const { rpcErrorMessage } = require("./rpc");

// `value` stays in English (it is the data written to the DB and read by the
// notes tools). Display text lives in the locale catalogs (`category.<value>`).

let __btn = 0;

const CATEGORIES = ["problem", "decision", "config", "snippet", "architecture", "user", "general"];
const SCOPES = ["all", "machine", "project"];

/**
 * Build one notes body surface.
 * @param {object} bundle
 * @param {any} bundle.ctx window context
 * @param {"panel"|"modal"} bundle.mode
 * @param {() => string | undefined | null} bundle.getServer bound server key
 * @param {object} bundle.renderMode shared { mode: "markdown"|"raw" } + sig
 * @param {() => string} bundle.currentProjectPath
 * @param {() => void} bundle.openAdd
 * @param {(note: any) => void} bundle.openEdit
 * @param {(() => void) | undefined} bundle.openSettings overlay-only
 * @param {(serverKey: string) => void} bundle.onServerChange overlay server picker
 */
function createNotesBody(bundle) {
    const ctx = bundle.ctx;
    const mode = bundle.mode;
    const modal = mode === "modal";
    const { I18n, Toast, Dialog, Composer, Popover, Servers, Server } = ctx.services;
    const api = bundle.api; // rpc client bound to getServer()

    const T = (key, args) => I18n.T(key, args);
    const localeId = () => I18n.Locale().id;
    // The panel and the overlay can mount at the same time: keys carry the
    // mode so the two surfaces never collide on identity or popover anchors.
    const K = (name) => `${mode}:${name}`;

    /* ---------- state ---------- */
    const query = ctx.CreateEditor("");
    const bump = ctx.CreateSignal();
    const listSig = ctx.CreateSignal();
    const filterSig = ctx.CreateSignal();
    const selSig = ctx.CreateSignal();

    let allNotes = [];
    let resNotes = [];
    let scopeFilter = [];
    let tagFilter = [];
    let categoryFilter = [];
    let showRetracted = false;
    let pinnedOnly = false;
    let selectedId = null;
    let detail = null;
    let revisionsOpen = false;
    let error = "";
    let loading = false;
    let saving = false;
    let whoami = "";
    let projects = []; // opencode project paths for the bound server
    let lastServer;
    let loadSeq = 0;

    /* ---------- derived helpers ---------- */
    const categoryLabel = (v) => T(`category.${v}`, undefined) === `category.${v}` ? v : T(`category.${v}`);
    const noteScopeLabel = (n) => {
        if (!n.scope || n.scope === "all") return "";
        if (n.scope === "machine") return T("scopeMachine");
        if (n.scope === "project") {
            const paths = n.projects ?? [];
            if (paths.length === 0) return T("scopeProject");
            return paths.map((p) => p.split("/").pop() ?? p).join(" · ");
        }
        return T("scopeProject");
    };
    const scopeOptionLabel = (opt) => {
        if (opt === "all") return T("scopeAll");
        if (opt === "machine") return T("scopeMachine");
        if (opt === "project") return T("scopeProject");
        return opt.split("/").pop() ?? opt;
    };
    const noteProjectPaths = () =>
        [...new Set(allNotes.filter((n) => n.scope === "project").flatMap((n) => n.projects))].sort((a, b) => a.localeCompare(b));
    const projectSectionLabel = (path) => projectLabel(path, noteProjectPaths());
    const scopeOptions = () => scopeOptionsOf(allNotes);
    const tagOptions = () => [...new Set(allNotes.flatMap(tagsOf))].sort((a, b) => a.localeCompare(b));

    const formatTime = (s) => {
        const ms = new Date(s).getTime();
        if (Number.isNaN(ms)) return s;
        return I18n.Date(ms, "dateTime");
    };

    /* ---------- loading ---------- */
    async function fetchProjects(serverKey) {
        try {
            const res = await Server.RequestAsync("GET", "/api/project", undefined, serverKey ? { server: serverKey } : undefined);
            if (!res.ok || !Array.isArray(res.json)) {
                projects = [];
                return;
            }
            projects = res.json
                .map((p) => p.canonical)
                .filter(Boolean)
                .sort((a, b) => a.localeCompare(b));
        } catch {
            projects = [];
        }
    }

    async function loadNotes() {
        const seq = ++loadSeq;
        const serverKey = bundle.getServer() ?? null;
        loading = true;
        error = "";
        if (serverKey !== lastServer) {
            lastServer = serverKey;
            allNotes = [];
            resNotes = [];
            detail = null;
            selectedId = null;
            projects = [];
            void fetchProjects(serverKey);
        }
        try {
            const all = (await api.list({ all: true, limit: 5000 })) ?? [];
            if (seq !== loadSeq) return;
            allNotes = Array.isArray(all) ? all : [];
            // Multi-select filters: drop only values that no longer exist.
            const nextScope = scopeFilter.filter((s) => allNotes.some((n) => noteMatchesScope(n, s)));
            const nextTag = tagFilter.filter((t) => allNotes.some((n) => tagsOf(n).includes(t)));
            scopeFilter = nextScope;
            tagFilter = nextTag;
            const q = query.Text().trim();
            resNotes = q ? ((await api.search({ query: q, all: true })) ?? []) : allNotes;
            if (seq !== loadSeq) return;
        } catch (e) {
            if (seq !== loadSeq) return;
            error = rpcErrorMessage(e);
            allNotes = [];
            resNotes = [];
            detail = null;
        } finally {
            if (seq === loadSeq) {
                loading = false;
                listSig.Fire();
            }
        }
    }

    async function reloadSelected(id) {
        if (id === null || id === undefined) {
            detail = null;
            return;
        }
        try {
            detail = (await api.detail(id)) ?? null;
        } catch {
            detail = null;
        }
    }

    // Keep the multi-select filters pointing only at values that still exist.
    function pruneFilters() {
        const existsScope = (s) => allNotes.some((n) => noteMatchesScope(n, s));
        const existsTag = (t) => allNotes.some((n) => tagsOf(n).includes(t));
        scopeFilter = pruneSelection(scopeFilter, existsScope);
        tagFilter = pruneSelection(tagFilter, existsTag);
    }

    /* ---------- actions ---------- */
    async function doAction(fn, arg, doneKey) {
        try {
            const res = await fn(arg);
            await loadNotes();
            if (!res || res.ok === false) {
                const message = (res && res.error) || T("toast.actionError");
                error = message;
                Toast.Error(T(doneKey), message);
                listSig.Fire();
                return;
            }
            await reloadSelected(selectedId);
            Toast.Success(T(doneKey));
            selSig.Fire();
        } catch (e) {
            const message = rpcErrorMessage(e);
            await loadNotes();
            error = message;
            Toast.Error(T(doneKey), message);
            listSig.Fire();
        }
    }

    async function confirmNote() {
        if (selectedId !== null) void doAction(api.confirm, selectedId, "toast.confirm");
    }
    async function disputeNote() {
        if (selectedId === null) return;
        const why = await Dialog.PromptAsync({
            title: T("prompt.dispute.title"),
            body: T("prompt.dispute.desc"),
            placeholder: T("prompt.dispute.placeholder"),
            confirmLabel: T("prompt.dispute.submit"),
        });
        if (why && why.trim()) void doAction(api.dispute, { id: selectedId, reason: why.trim() }, "toast.dispute");
    }
    async function retractNote() {
        if (selectedId === null) return;
        const why = await Dialog.PromptAsync({
            title: T("prompt.retract.title"),
            body: T("prompt.retract.desc"),
            placeholder: T("prompt.retract.placeholder"),
            confirmLabel: T("prompt.retract.submit"),
        });
        if (why === null || why === undefined) return;
        void doAction(api.retract, { id: selectedId, reason: why.trim() || undefined }, "toast.retract");
    }
    async function pinNote() {
        if (selectedId !== null) void doAction(api.pin, selectedId, "toast.pin");
    }
    async function unpinNote() {
        if (selectedId !== null) void doAction(api.unpin, selectedId, "toast.unpin");
    }
    async function deleteNote() {
        if (selectedId === null) return;
        const ok = await Dialog.ConfirmAsync({
            title: T("prompt.delete.title"),
            body: T("prompt.delete.desc", { id: selectedId }),
            confirmLabel: T("prompt.delete.confirm"),
            destructive: true,
        });
        if (ok) void doAction(api.delete, { id: selectedId }, "toast.remove");
    }
    async function restoreRevision(rev) {
        if (selectedId === null) return;
        const ok = await Dialog.ConfirmAsync({
            title: T("prompt.restore.title"),
            body: T("prompt.restore.desc", { id: rev.id }),
            confirmLabel: T("prompt.restore.confirm"),
            destructive: true,
        });
        if (ok) void doAction(api.restore, { id: selectedId, revisionId: rev.id }, "toast.restore");
    }

    /* ---------- composer context ---------- */
    function noteAsQuote(n) {
        const state = n.retractedAt ? "retracted" : n.disputedAt ? "disputed" : n.verifiedAt ? "verified" : "";
        const meta = [
            String(n.category),
            n.scope && n.scope !== "all" ? `scope: ${n.scope}${n.projects.length ? ` (${n.projects.join(", ")})` : ""}` : "",
            n.tags ? `tags: ${n.tags}` : "",
            n.author ? `author: ${n.author}` : "",
            formatTime(n.timestamp),
            state,
        ]
            .filter(Boolean)
            .join(" · ");
        return `#${n.id} — ${n.title}\n${meta}\n\n${n.content}`;
    }
    function addToContext(n) {
        if (!Composer.Active()) {
            Toast.Error(T("toast.noSession"), T("toast.noSessionHint"));
            return;
        }
        if (!Composer.Quotable()) {
            Toast.Error(T("toast.contextUnavailable"), T("toast.contextUnavailableHint"));
            return;
        }
        Composer.AttachQuote({
            text: noteAsQuote(n),
            label: `#${n.id} ${n.title}`,
            source: T("quote.source", { id: n.id }),
        });
        Toast.Success(T("toast.attach", { id: n.id }));
    }

    /* ---------- selection ---------- */
    function toggleNote(id) {
        if (selectedId === id) {
            selectedId = null;
            detail = null;
        } else {
            selectedId = id;
            revisionsOpen = false;
            void reloadSelected(id);
        }
        selSig.Fire();
    }

    /* ---------- filter combo popovers ---------- */
    // One shared search editor for whichever combo is open (only one at a time).
    const comboSearch = ctx.CreateEditor("");
    let comboWhich = null;

    function openCombo(which) {
        comboWhich = which;
        comboSearch.SetText("");
        // The popover is registered by the caller (init) under `comboPopoverId`.
        Popover.Open({
            id: bundle.comboPopoverId,
            anchorKey: K(`filter-btn-${which}`),
            triggerKey: K(`filter-btn-${which}`),
            data: { which },
        });
    }

    function comboOptions(which) {
        if (which === "scope") return scopeOptions();
        if (which === "category") return CATEGORIES;
        if (which === "tag") return tagOptions();
        return [];
    }
    function comboSelected(which) {
        if (which === "scope") return scopeFilter;
        if (which === "category") return categoryFilter;
        if (which === "tag") return tagFilter;
        return [];
    }
    function toggleComboValue(which, value) {
        const cur = comboSelected(which);
        const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
        if (which === "scope") scopeFilter = next;
        else if (which === "category") categoryFilter = next;
        else if (which === "tag") tagFilter = next;
        filterSig.Fire();
    }
    function clearCombo(which) {
        if (which === "scope") scopeFilter = [];
        else if (which === "category") categoryFilter = [];
        else if (which === "tag") tagFilter = [];
        filterSig.Fire();
    }

    /** Render the shared combo popover content (search + checkboxes + clear). */
    function renderComboPopover(view, props) {
        const which = (props.data && props.data.which) || comboWhich;
        const version = `${which}:${localeId()}:${comboSearch.Version()}:${filterSig.Version()}:${listSig.Version()}`;
        return view.Memo(K("combo-popover"), version, () => buildComboPopover(view, which));
    }

    function buildComboPopover(view, which) {
        const options = filterByQuery(comboOptions(which), comboSearch.Text());
        const selected = comboSelected(which);
        const label = T(which === "scope" ? "filter.scope.label" : which === "category" ? "filter.category.label" : "filter.tag.label");
        const rows = options.length === 0
            ? [ui.text(T("filter.none"), { size: 13, color: "text-weak", py: 8, px: 8 })]
            : options.map((opt) =>
                ui.checkbox({
                    key: K(`combo-opt-${which}-${opt}`),
                    text: which === "scope" ? scopeOptionLabel(opt) : which === "category" ? categoryLabel(opt) : opt,
                    checked: selected.includes(opt),
                    onChange: view.Handler(() => toggleComboValue(which, opt)),
                })
            );
        // The popover shell owns placement, focus and dismissal — not the
        // surface: the content paints it (opaque fill + border + elevation),
        // or the list behind bleeds through (Rafael, 2026-12-18).
        return ui.col({ w: "full", gap: 6, pad: 8, fill: "surface-1", border: "border-weak", radius: 8, shadow: "floating" }, [
            ui.field({ key: K(`combo-search-${which}`), editor: comboSearch, placeholder: T("filter.searchPlaceholder"), icon: "magnifying-glass" }),
            ui.col({ w: "full", gap: 4, maxH: 240, scrollY: true }, rows),
            ui.row({ w: "full", justify: "end" }, [
                ui.button({
                    key: K(`combo-clear-${which}`),
                    text: T("filter.clear"),
                    size: "small",
                    variant: "ghost",
                    disabled: selected.length === 0,
                    onPress: view.Handler(() => clearCombo(which)),
                }),
            ]),
            ui.text(label, { size: 11, color: "text-weaker" }),
        ]);
    }

    /* ---------- render helpers ---------- */
    const isConfirmed = (n) => n.verifiedAt !== undefined && n.disputedAt === undefined && n.retractedAt === undefined;

    function tagChips(n, max) {
        const tags = tagsOf(n);
        if (tags.length === 0) return null;
        const shown = max === undefined ? tags : tags.slice(0, max);
        const chips = shown.map((t) => ui.badge({ key: `tag-chip-${t}`, text: t }));
        if (max !== undefined && tags.length > shown.length) {
            chips.push(ui.badge({ key: "tag-more", text: `+${tags.length - shown.length}` }));
        }
        return ui.row({ gap: 4, wrap: true }, chips);
    }

    function card(view, n) {
        const selected = selectedId === n.id;
        const headerChildren = [
            ui.text(`#${n.id}`, { size: 12, color: "text-faint", mono: true }),
            ui.text(categoryLabel(n.category), { size: 12, color: "text-weak", noWrap: true }),
            ui.text(n.title, { size: 13, weight: "medium", color: "text-strong", truncate: true, shrink: true }),
        ];
        if (n.retractedAt !== undefined) headerChildren.push(ui.pill({ text: T("badge.retracted"), tone: "danger" }));
        if (n.disputedAt !== undefined) headerChildren.push(ui.pill({ text: T("badge.disputed"), tone: "warning" }));

        const headRowChildren = [
            ui.row({ gap: 8, align: "center", shrink: true }, headerChildren),
        ];
        if (!modal) {
            headRowChildren.push(
                ui.iconButton({
                    key: K(`attach-${n.id}`),
                    icon: "plus",
                    label: T("actions.attachTooltip"),
                    variant: "ghost-muted",
                    size: "small",
                    onPress: view.Handler(() => addToContext(n)),
                })
            );
        }
        const headRow = ui.row({ w: "full", gap: 8, align: "center" }, headRowChildren);

        const pills = [];
        if (isConfirmed(n)) pills.push(ui.pill({ text: T("badge.verified"), tone: "success" }));
        const scopeLabel = noteScopeLabel(n);
        if (scopeLabel) {
            pills.push(ui.badge({ key: "badge-scope", text: scopeLabel }));
        }
        const chips = tagChips(n, 2);
        if (chips) pills.push(chips);

        const cardKey = K(`card-${n.id}`);
        const children = [
            ui.col(
                {
                    w: "full",
                    gap: 4,
                    pad: 8,
                    radius: 6,
                    fill: selected ? "surface-selected" : "surface-1",
                    border: "border-weak",
                    hover: "surface-hover",
                    focusable: true,
                    label: n.title,
                    onPress: view.Handler((event) => {
                        // The attach button nests inside the header: ignore
                        // presses that came from a nested element (its own
                        // key), else both the action and the toggle fire.
                        if (event?.key !== undefined && event.key !== cardKey) return;
                        toggleNote(n.id);
                    }),
                },
                [
                    headRow,
                    pills.length > 0 ? ui.row({ gap: 4, wrap: true, px: 8, pb: 8 }, pills) : null,
                ],
            ),
        ];

        if (selected) {
            children.push(noteBody(view, n));
        }
        return ui.col({ w: "full", gap: 4 }, children);
    }

    function noteBody(view, n) {
        const raw = bundle.renderMode.mode === "raw";
        const meta = [ui.text(formatTime(n.timestamp), { size: 12, color: "text-weaker" })];
        if (n.author) meta.push(ui.text(T("meta.author", { author: n.author }), { size: 12, color: "text-weaker" }));
        meta.push(
            ui.iconButton({
                key: K(`render-${n.id}`),
                icon: raw ? "outline-eye" : "code",
                label: raw ? T("render.showMarkdown") : T("render.showSource"),
                variant: "ghost-muted",
                size: "small",
                pressed: raw,
                onPress: view.Handler(() => {
                    bundle.renderMode.mode = raw ? "markdown" : "raw";
                    bundle.renderSig.Fire();
                }),
            })
        );

        const content = raw
            ? ui.box({ w: "full", pad: 8, radius: 6, fill: "surface-2" }, [
                ui.text(n.content, { size: 13, mono: true, wrap: true, selectable: true }),
            ])
            : ui.markdown({ source: n.content, size: 13, selectable: true });

        const actions = [
            ui.iconButton({
                key: K(`pin-${n.id}`),
                icon: n.pinned ? "close-small" : "lock",
                label: n.pinned ? T("actions.unpin") : T("actions.pin"),
                variant: "ghost-muted",
                size: "small",
                pressed: n.pinned,
                onPress: view.Handler(() => (n.pinned ? unpinNote() : pinNote())),
            }),
        ];
        if (!isConfirmed(n)) {
            actions.push(
                ui.iconButton({
                    key: K(`confirm-${n.id}`),
                    icon: "circle-check",
                    label: T("actions.confirm"),
                    variant: "ghost-muted",
                    size: "small",
                    onPress: view.Handler(() => confirmNote()),
                })
            );
        }
        actions.push(
            ui.iconButton({
                key: K(`dispute-${n.id}`),
                icon: "outline-hexagonal-warning",
                label: T("actions.dispute"),
                variant: "ghost-muted",
                size: "small",
                onPress: view.Handler(() => disputeNote()),
            }),
            ui.iconButton({
                key: K(`retract-${n.id}`),
                icon: "archive",
                label: T("actions.retract"),
                variant: "ghost-muted",
                size: "small",
                color: "status-danger",
                onPress: view.Handler(() => retractNote()),
            }),
            ui.box({ grow: 1 }),
            ui.iconButton({
                key: K(`edit-${n.id}`),
                icon: "edit",
                label: T("actions.edit"),
                variant: "ghost-muted",
                size: "small",
                onPress: view.Handler(() => bundle.openEdit(n)),
            }),
            ui.iconButton({
                key: K(`delete-${n.id}`),
                icon: "trash",
                label: T("actions.remove"),
                variant: "ghost-muted",
                size: "small",
                color: "status-danger",
                onPress: view.Handler(() => deleteNote()),
            }),
        );

        const revs = (detail && detail.revisions) || [];
        const revSection = [
            ui.button({
                key: K(`revs-toggle-${n.id}`),
                text: T("revisions.label") + (revs.length > 0 ? ` · ${revs.length}` : ""),
                icon: "outline-rotate-clockwise",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => {
                    revisionsOpen = !revisionsOpen;
                    selSig.Fire();
                }),
            }),
        ];
        if (revisionsOpen) {
            if (revs.length === 0) {
                revSection.push(ui.text(T("revisions.empty"), { size: 12, color: "text-weak", py: 4 }));
            } else {
                for (const r of revs) {
                    revSection.push(
                        ui.col({ w: "full", gap: 4, pad: 8, radius: 6, fill: "surface-2" }, [
                            ui.text(T("revisions.head", { id: r.id, revised: formatTime(r.revisedAt), since: formatTime(r.timestamp) }), {
                                size: 12,
                                color: "text-weak",
                            }),
                            bundle.renderMode.mode === "raw"
                                ? ui.text(r.content, { size: 13, mono: true, wrap: true, selectable: true })
                                : ui.markdown({ source: r.content, size: 13, selectable: true }),
                            ui.iconButton({
                                key: K(`restore-${r.id}`),
                                icon: "arrow-undo-down",
                                label: T("prompt.restore.confirm"),
                                variant: "ghost-muted",
                                size: "small",
                                onPress: view.Handler(() => restoreRevision(r)),
                            }),
                        ])
                    );
                }
            }
        }

        return ui.col({ w: "full", gap: 8, pad: 8 }, [
            ui.row({ w: "full", gap: 8, align: "center", wrap: true }, meta),
            content,
            ui.row({ w: "full", gap: 4, align: "center", wrap: true }, actions),
            ui.col({ w: "full", gap: 4 }, revSection),
        ]);
    }

    /* ---------- filter combo buttons ---------- */
    function comboButton(view, which) {
        const selected = comboSelected(which);
        const placeholder = T(which === "scope" ? "filter.scope.placeholder" : which === "category" ? "filter.category.placeholder" : "filter.tag.placeholder");
        const labelKey = which === "scope" ? "filter.scope.label" : which === "category" ? "filter.category.label" : "filter.tag.label";
        return ui.col({ gap: 2 }, [
            ui.text(T(labelKey), { size: 11, color: "text-weak" }),
            ui.button({
                key: K(`filter-btn-${which}`),
                text: displayOf(selected, placeholder),
                size: "small",
                variant: selected.length > 0 ? "ghost" : "ghost-muted",
                menuTrigger: false,
                onPress: view.Handler(() => openCombo(which)),
            }),
        ]);
    }

    /* ---------- main render ---------- */
    function render(view) {
        // s8: the Memo wrap was the pointer-focus killer in panel context —
        // the cached node loses pointer-click focus routing. Rebuild on every
        // invalidation instead; the version string stays ONLY as a reactive
        // tracking guard for signals buildBody does not read itself.
        const version = `${mode}:${localeId()}:${listSig.Version()}:${filterSig.Version()}:${selSig.Version()}:${bundle.renderSig.Version()}`;
        void version;
        return buildBody(view);
    }

    function buildBody(view) {
        const filtered = applyFilters(resNotes, {
            scope: modal ? scopeFilter : [],
            tag: tagFilter,
            category: categoryFilter,
            showRetracted,
            pinnedOnly,
            projectOnly: !modal,
            projectPath: bundle.currentProjectPath(),
        });
        const ordered = orderNotes(filtered, projectSectionLabel, { byProject: modal });
        pruneFilters();

        const count = filtered.length;
        const q = query.Text().trim();
        const emptyTitle = q ? T("empty.search", { query: q }) : showRetracted ? T("empty.retracted") : !modal ? T("empty.project") : T("empty.none");
        const emptyHint = q ? T("empty.hint.search") : showRetracted ? T("empty.hint.retracted") : !modal ? T("empty.hint.project") : T("empty.hint.none");

        // Header.
        const headerChildren = [
            ui.icon("file-document", { size: 16, color: "text-weak" }),
            ui.text(T("notesTitle"), { size: 15, weight: "semibold", color: "text-strong" }),
            ui.text(T("notesCount", { count }), { size: 12, color: "text-faint" }),
            ui.box({ grow: 1 }),
            ui.button({
                key: K("new-note"),
                text: T("newNote"),
                icon: "plus",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => bundle.openAdd()),
            }),
        ];
        if (bundle.openSettings) {
            headerChildren.push(
                ui.button({
                    key: K("open-settings"),
                    text: T("settings.button"),
                    size: "small",
                    variant: "ghost-muted",
                    onPress: view.Handler(() => bundle.openSettings()),
                })
            );
        }
        const header = ui.row({ w: "full", gap: 8, align: "center" }, headerChildren);

        // Server picker (overlay only).
        let serverRow = null;
        if (modal) {
            const servers = Servers.List();
            const current = bundle.getServer() ?? "";
            serverRow = ui.row({ w: "full", gap: 8, align: "center" }, [
                ui.text(T("serverSelect.label"), { size: 12, color: "text-weak" }),
                ui.select({
                    key: K("server-select"),
                    value: current,
                    placeholder: T("server.fallback"),
                    options: servers.map((s) => ({ value: s.key, label: s.name })),
                    onChange: view.Handler((event) => bundle.onServerChange(event.value)),
                }),
            ]);
        }

        // Search + filter chips + combos.
        // Search + filter chips + combos. s8 final shape: Memo wrap removed
        // (cached re-render was the pointer-focus killer on 2.6.4); row wrapper,
        // composite props and debounced search all kept.
        const searchRow = ui.row({ w: "full", gap: 8 }, [
            ui.field({ key: K("search"), editor: query, label: T("searchLabel"), placeholder: T("searchPlaceholder"), icon: "magnifying-glass", grow: 1, clearable: true }),
        ]);
        const chips = ui.row({ w: "full", gap: 6 }, [
            ui.button({
                key: K("chip-retracted"),
                text: T("filterRetracted"),
                size: "small",
                variant: showRetracted ? "contrast" : "ghost-muted",
                pressed: showRetracted,
                onPress: view.Handler(() => {
                    showRetracted = !showRetracted;
                    filterSig.Fire();
                }),
            }),
            ui.button({
                key: K("chip-pinned"),
                text: T("filterPinned"),
                size: "small",
                variant: pinnedOnly ? "contrast" : "ghost-muted",
                pressed: pinnedOnly,
                onPress: view.Handler(() => {
                    pinnedOnly = !pinnedOnly;
                    filterSig.Fire();
                }),
            }),
        ]);
        const combos = [];
        if (modal && scopeOptions().length > 0) combos.push(comboButton(view, "scope"));
        combos.push(comboButton(view, "category"));
        if (tagOptions().length > 0) combos.push(comboButton(view, "tag"));
        const comboRow = combos.length > 0 ? ui.row({ w: "full", gap: 8, align: "end" }, combos) : null;

        // List or empty state.
        let listNode;
        if (loading) {
            listNode = ui.row({ w: "full", gap: 8, align: "center", py: 12, justify: "center" }, [
                ui.loader({ size: 16 }),
                ui.text(T("loading"), { size: 13, color: "text-weak" }),
            ]);
        } else if (error !== "") {
            listNode = ui.box({ w: "full", pad: 10, radius: 6, fill: "status-danger-bg", border: "status-danger" }, [
                ui.text(error, { size: 13, color: "status-danger-strong", wrap: true }),
            ]);
        } else if (count === 0) {
            listNode = ui.col({ w: "full", gap: 4, align: "center", py: 24 }, [
                ui.icon("file-document", { size: 24, color: "icon-weaker" }),
                ui.text(emptyTitle, { size: 14, weight: "medium", color: "text-strong", textAlign: "center" }),
                ui.text(emptyHint, { size: 12, color: "text-weak", textAlign: "center" }),
            ]);
        } else {
            const sectionLabelFor = (note) => {
                if (!modal) return note.pinned ? T("group.pinned") : T("group.others");
                const project = note.scope === "project" && note.projects[0] ? projectSectionLabel(note.projects[0]) : T("group.others");
                return note.pinned ? `${project} · ${T("group.pinned")}` : project;
            };
            listNode = ui.virtualList({
                key: K("notes-list"),
                w: "full",
                grow: 1,
                count: ordered.length,
                estimatedRowHeight: 64,
                gap: 6,
                version: `${localeId()}:${listSig.Version()}:${filterSig.Version()}:${selSig.Version()}:${bundle.renderSig.Version()}`,
                rowKey: (index) => String(ordered[index].id),
                renderRow: (index) => {
                    const note = ordered[index];
                    const prev = index > 0 ? ordered[index - 1] : null;
                    const showHeader = !prev || sectionKeyOf(prev, { byProject: modal }) !== sectionKeyOf(note, { byProject: modal });
                    const rows = [];
                    if (showHeader) {
                        rows.push(ui.text(sectionLabelFor(note), { size: 11, weight: "medium", color: "text-weak", pt: 6 }));
                    }
                    rows.push(card(view, note));
                    return ui.col({ w: "full", gap: 4 }, rows);
                },
            });
        }

        // Click-to-focus fix (fieldlab V16): a `ui.row` as DIRECT child of a
        // filled col kills pointer-focus on its editors; one plain col between
        // the filled root and the rows restores it with identical spacing.
        return ui.col({ w: "full", h: "full", fill: "bg-base", pad: 12 }, [
            ui.col({ w: "full", grow: 1, gap: 10 }, [
                header,
                serverRow,
                searchRow,
                chips,
                comboRow,
                listNode,
            ]),
        ]);
    }

    // Isolation A (s8): Memo stays stripped; debounced refetch RESTORED — tests
    // whether the re-render trigger alone kills pointer-focus in the panel.
    let searchTimer = null;
    query.Changed.Connect(() => {
        if (searchTimer) task.cancel(searchTimer);
        searchTimer = task.delay(0.25, () => {
            searchTimer = null;
            void loadNotes();
        });
    });

    // Resolve the OS user once (the form seeds its read-only author from it).
    async function ensureWhoami() {
        if (whoami) return whoami;
        try {
            const res = await api.whoami();
            whoami = typeof res === "string" ? res : "";
        } catch {
            whoami = "";
        }
        return whoami;
    }

    return {
        render,
        load: loadNotes,
        renderComboPopover,
        openCombo,
        getLoading: () => loading,
        whoami: () => whoami,
        setWhoami: (v) => {
            whoami = v;
        },
        getProjects: () => projects,
        getNoteProjectPaths: noteProjectPaths,
        ensureWhoami,
        api,
        reloadDetail: reloadSelected,
    };
}

module.exports = { createNotesBody, CATEGORIES, SCOPES };