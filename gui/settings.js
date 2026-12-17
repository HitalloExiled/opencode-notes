// Notes GUI — the injection-settings dialog. Psychoscript port of
// NotesSettingsDialog in src/gui/launcher.tsx: the four scalar caps plus the
// per-project overrides, edited wholesale over `getLimits`/`setLimits` against
// the overlay's bound server.
//
// Reactivity: the four scalar editors are host-owned (Version() in the memo);
// override rows are plain objects with a per-row limit editor, created at
// runtime (they are ephemeral — no hot-reload identity needed).

const ui = require("@opencode/ui");

const { createRpc, rpcErrorMessage } = require("./rpc");

/** Floor for the block-size field, mirroring the store's `MAX_FLOOR`. */
const MAX_FLOOR = 501;

/**
 * Build the injection-settings dialog.
 * @param {object} bundle
 * @param {any} bundle.ctx window context
 * @param {() => string | undefined | null} bundle.getServer the overlay's bound server key
 * @param {() => void} bundle.onClosed re-open the overlay after a save, cancel or dismiss
 */
function createNotesSettings(bundle) {
    const ctx = bundle.ctx;
    const { I18n, Dialog, Toast, Server } = ctx.services;

    const T = (key, args) => I18n.T(key, args);
    const localeId = () => I18n.Locale().id;

    const api = createRpc(Server, bundle.getServer);

    // The four scalar caps; numbers stay strings while the fields are edited.
    const globalEd = ctx.CreateEditor("");
    const projectEd = ctx.CreateEditor("");
    const indexEd = ctx.CreateEditor("");
    const maxEd = ctx.CreateEditor("");

    const settingsSig = ctx.CreateSignal();

    let overrides = []; // [{ project: string, limitEd: Editor }]
    let projects = [];
    let loading = true;
    let saving = false;
    let error = "";

    /** Load the saved config and the project list (called when the dialog opens). */
    async function load() {
        loading = true;
        error = "";
        saving = false;
        settingsSig.Fire();
        try {
            const limits = await api.getLimits();
            globalEd.SetText(String(limits.global));
            projectEd.SetText(String(limits.project));
            indexEd.SetText(String(limits.index));
            maxEd.SetText(String(limits.max));
            overrides = (limits.overrides ?? []).map((o) => ({
                project: o.project,
                limitEd: ctx.CreateEditor(String(o.limit)),
            }));
        } catch (e) {
            error = rpcErrorMessage(e);
        } finally {
            loading = false;
            settingsSig.Fire();
        }
        // Project list for the override rows, same origin as the RPC.
        try {
            const server = bundle.getServer();
            const res = await Server.RequestAsync("GET", "/api/project", undefined, server ? { server } : undefined);
            projects =
                res.ok && Array.isArray(res.json)
                    ? res.json.map((p) => p.canonical).filter(Boolean).sort((a, b) => a.localeCompare(b))
                    : [];
        } catch {
            projects = [];
        }
        settingsSig.Fire();
    }

    const parse = (raw) => {
        const value = Number(raw);
        return raw.trim() !== "" && Number.isInteger(value) ? value : null;
    };

    function addOverride() {
        overrides = [...overrides, { project: "", limitEd: ctx.CreateEditor("") }];
        settingsSig.Fire();
    }

    function setOverrideProject(row, project) {
        overrides = overrides.map((o, i) => (i === row ? { ...o, project } : o));
        settingsSig.Fire();
    }

    function removeOverride(row) {
        overrides = overrides.filter((_, i) => i !== row);
        settingsSig.Fire();
    }

    /** Esc / click outside: back to the overlay, like Cancel. */
    function onDismiss() {
        bundle.onClosed();
    }

    async function save() {
        error = "";
        const global = parse(globalEd.Text());
        const project = parse(projectEd.Text());
        const index = parse(indexEd.Text());
        const max = parse(maxEd.Text());
        if (
            global === null ||
            global < 0 ||
            project === null ||
            project < 0 ||
            index === null ||
            index < 0 ||
            max === null ||
            max < MAX_FLOOR
        ) {
            error = T("settings.invalid");
            settingsSig.Fire();
            return;
        }
        const rows = [];
        for (const o of overrides) {
            if (!o.project) {
                error = T("settings.overrides.projectRequired");
                settingsSig.Fire();
                return;
            }
            const limit = parse(o.limitEd.Text());
            if (limit === null || limit < 0) {
                error = T("settings.invalid");
                settingsSig.Fire();
                return;
            }
            rows.push({ project: o.project, limit });
        }
        saving = true;
        settingsSig.Fire();
        try {
            await api.setLimits({ global, project, overrides: rows, index, max });
            Toast.Success(T("settings.saved"));
            bundle.onClosed();
        } catch (e) {
            error = rpcErrorMessage(e);
        } finally {
            saving = false;
            settingsSig.Fire();
        }
    }

    /* ---------- render ---------- */

    function render(view) {
        const limitVersions = overrides.map((o) => o.limitEd.Version()).join(",");
        const version = `${localeId()}:${globalEd.Version()}:${projectEd.Version()}:${indexEd.Version()}:${maxEd.Version()}:${limitVersions}:${settingsSig.Version()}`;
        return view.Memo("notes-settings", version, () => buildSettings(view));
    }

    function buildSettings(view) {
        const label = (text) => ui.text(text, { size: 12, color: "text-weak" });
        const hint = (text) => ui.text(text, { size: 11, color: "text-faint" });

        const scalar = (key, ed, labelKey, hintKey) =>
            ui.col({ grow: 1, gap: 4 }, [
                label(T(labelKey)),
                ui.field({ key, editor: ed }),
                hint(T(hintKey)),
            ]);

        const children = [];

        if (loading) {
            children.push(ui.row({ w: "full", gap: 8, align: "center", py: 12 }, [
                ui.loader({ size: 14 }),
                ui.text(T("loading"), { size: 13, color: "text-weak" }),
            ]));
        } else {
            children.push(
                ui.row({ w: "full", gap: 12, align: "start" }, [
                    scalar("settings-global", globalEd, "settings.global.label", "settings.global.hint"),
                    scalar("settings-project", projectEd, "settings.project.label", "settings.project.hint"),
                ])
            );
            children.push(
                ui.row({ w: "full", gap: 12, align: "start" }, [
                    scalar("settings-index", indexEd, "settings.index.label", "settings.index.hint"),
                    scalar("settings-max", maxEd, "settings.max.label", "settings.max.hint"),
                ])
            );

            // Per-project overrides.
            const overrideRows =
                overrides.length === 0
                    ? [hint(T("settings.overrides.empty"))]
                    : overrides.map((o, row) =>
                        ui.row({ w: "full", gap: 8, align: "center" }, [
                            ui.select({
                                key: `override-project-${row}`,
                                value: o.project,
                                placeholder: T("settings.overrides.project"),
                                options: projects.map((p) => ({ value: p, label: p.split("/").pop() ?? p })),
                                grow: 1,
                                onChange: view.Handler((event) => setOverrideProject(row, event.value)),
                            }),
                            ui.field({
                                key: `override-limit-${row}`,
                                editor: o.limitEd,
                                w: 100,
                                placeholder: T("settings.overrides.limit"),
                            }),
                            ui.iconButton({
                                key: `override-remove-${row}`,
                                icon: "trash",
                                label: T("settings.overrides.remove"),
                                variant: "ghost-muted",
                                size: "small",
                                onPress: view.Handler(() => removeOverride(row)),
                            }),
                        ])
                    );
            children.push(
                ui.col({ w: "full", gap: 8 }, [
                    ui.row({ w: "full", gap: 8, align: "center" }, [
                        ui.text(T("settings.overrides.label"), { size: 13, weight: "semibold", color: "text-strong" }),
                        ui.box({ grow: 1 }),
                        ui.button({
                            key: "override-add",
                            text: T("settings.overrides.add"),
                            icon: "plus",
                            size: "small",
                            variant: "ghost",
                            onPress: view.Handler(() => addOverride()),
                        }),
                    ]),
                    ...overrideRows,
                ])
            );

            if (error !== "") {
                children.push(ui.text(error, { size: 12, color: "status-danger" }));
            }
        }

        children.push(
            ui.row({ w: "full", gap: 8, justify: "end", mt: 4 }, [
                ui.button({
                    key: "settings-cancel",
                    text: T("settings.cancel"),
                    size: "small",
                    variant: "ghost",
                    onPress: view.Handler(() => onDismiss()),
                }),
                ui.button({
                    key: "settings-save",
                    text: T("settings.save"),
                    size: "small",
                    variant: "contrast",
                    loading: saving,
                    disabled: loading || saving,
                    onPress: view.Handler(() => {
                        void save();
                    }),
                }),
            ])
        );

        return ui.col({ w: "full", gap: 12 }, children);
    }

    return {
        render,
        load,
        onDismiss,
    };
}

module.exports = { createNotesSettings, MAX_FLOOR };