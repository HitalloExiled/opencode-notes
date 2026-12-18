// Notes GUI — the add/edit form, one dialog shared by the side panel and the
// global overlay. Psychoscript port of the form half of src/gui/view.tsx.
//
// Reactivity: the non-text state (scope, projects, saving, error) lives in a
// closure and fires `formSig`; the text fields are host-owned Editors whose
// Version() is read in the render memo, so typing redraws without wiring.

const ui = require("@opencode/ui");

const { rpcErrorMessage } = require("./rpc");

// `value` stays in English (it is the data written to the DB and read by the
// notes tools). Display text lives in the locale catalogs (`category.<value>`).
const CATEGORIES = ["problem", "decision", "config", "snippet", "architecture", "user", "general"];
const SCOPES = ["all", "machine", "project"];

function defaultForm() {
    return {
        mode: "add",
        id: null,
        category: "problem",
        title: "",
        content: "",
        tags: "",
        author: "",
        scope: "all",
        projects: [],
    };
}

/**
 * Build the shared notes form.
 * @param {object} bundle
 * @param {any} bundle.ctx window context
 * @param {object} bundle.panelBody the panel surface (api, load, whoami, reloadDetail, getProjects)
 * @param {object} bundle.overlayBody the overlay surface
 * @param {() => string} bundle.currentProjectPath seeds the project scope
 * @param {() => void} bundle.onFormOpen re-register the form dialog with the current title (init)
 */
function createNotesForm(bundle) {
    const ctx = bundle.ctx;
    const { I18n, Dialog, Popover } = ctx.services;

    const T = (key, args) => I18n.T(key, args);
    const localeId = () => I18n.Locale().id;

    // Host-owned editors: the same fields survive a hot reload.
    const titleEd = ctx.CreateEditor("");
    const contentEd = ctx.CreateEditor("");
    const tagsEd = ctx.CreateEditor("");
    const authorEd = ctx.CreateEditor("");
    const projectSearchEd = ctx.CreateEditor("");

    const formSig = ctx.CreateSignal();

    let form = defaultForm();
    let origin = "panel"; // which surface opened the form: "panel" | "modal"
    let saving = false;
    let error = "";

    function categoryLabel(v) {
        const t = T(`category.${v}`, undefined);
        return t === `category.${v}` ? v : t;
    }
    const scopeLabel = (s) => T(s === "all" ? "scopeAll" : s === "machine" ? "scopeMachine" : "scopeProject");

    function originBody() {
        return origin === "modal" ? bundle.overlayBody : bundle.panelBody;
    }

    /** The dialog's heading for the current mode (init registers it with this). */
    function dialogTitle() {
        return form.mode === "add" ? T("form.overlay.add") : T("form.overlay.edit");
    }

    function seedEditors() {
        titleEd.SetText(form.title);
        contentEd.SetText(form.content);
        tagsEd.SetText(form.tags);
        authorEd.SetText(form.author);
        projectSearchEd.SetText("");
    }

    /** Resolve the OS user and open the form pre-filled for a new note. */
    async function openAdd(who) {
        origin = who;
        const body = originBody();
        const author = await body.ensureWhoami();
        form = defaultForm();
        form.author = author;
        const path = (bundle.currentProjectPath() || "").trim();
        form.projects = path ? [path] : [];
        seedEditors();
        saving = false;
        error = "";
        formSig.Fire();
        bundle.onFormOpen();
        Dialog.Open("form");
    }

    /** Open the form pre-filled with an existing note. */
    function openEdit(note, who) {
        origin = who;
        form = {
            mode: "edit",
            id: note.id,
            category: note.category ?? "problem",
            title: note.title ?? "",
            content: note.content ?? "",
            tags: note.tags || "",
            author: note.author || "",
            scope: note.scope ?? "all",
            projects: [...(note.projects ?? [])],
        };
        seedEditors();
        saving = false;
        error = "";
        formSig.Fire();
        bundle.onFormOpen();
        Dialog.Open("form");
    }

    /** Close the form and return to the surface that opened it. */
    function closeForm() {
        if (origin === "modal") Dialog.Open("overlay");
        else Dialog.Close();
    }

    /** Esc / click outside: same as Cancel. */
    function onDismiss() {
        closeForm();
    }

    async function save() {
        const title = titleEd.Text().trim();
        const content = contentEd.Text().trim();
        if (title.length === 0 || content.length === 0) {
            error = T("form.required");
            formSig.Fire();
            return;
        }
        const tags = tagsEd.Text().trim();
        const author = authorEd.Text().trim();
        // (scope, projects) are a pair: the project set only travels with
        // project scope; for other scopes it is omitted so the store clears it.
        const projects = form.scope === "project" ? form.projects : undefined;
        saving = true;
        error = "";
        formSig.Fire();
        const body = originBody();
        try {
            const res =
                form.mode === "add"
                    ? await body.api.add({
                        category: form.category,
                        title,
                        content,
                        tags: tags || undefined,
                        author: author || undefined,
                        scope: form.scope,
                        projects,
                    })
                    : await body.api.update({
                        id: form.id,
                        title,
                        content,
                        tags: tags || undefined,
                        category: form.category,
                        scope: form.scope,
                        projects,
                    });
            if (res.ok) {
                form = defaultForm();
                void body.load();
                void body.reloadDetail(res.note ? res.note.id : null);
                closeForm();
            } else {
                error = res.error ?? T("form.saveError");
            }
        } catch (e) {
            error = rpcErrorMessage(e);
        } finally {
            saving = false;
            formSig.Fire();
        }
    }

    /* ---------- project picker popover ---------- */

    function openProjectPicker() {
        projectSearchEd.SetText("");
        Popover.Open({
            id: "form-project",
            anchorKey: "form-project-btn",
            triggerKey: "form-project-btn",
        });
    }

    function toggleProject(path) {
        form.projects = form.projects.includes(path)
            ? form.projects.filter((p) => p !== path)
            : [...form.projects, path];
        formSig.Fire();
    }

    function clearProjects() {
        form.projects = [];
        formSig.Fire();
    }

    /** Render the project picker popover (search + checkboxes + clear). */
    function renderProjectPopover(view) {
        const version = `${localeId()}:${projectSearchEd.Version()}:${formSig.Version()}`;
        void version; // s8: tracking guard only; Memo wrap removed (pointer-focus killer)
        return buildProjectPopover(view);
    }

    function buildProjectPopover(view) {
        const projects = originBody().getProjects();
        const q = projectSearchEd.Text().trim().toLowerCase();
        const options = q ? projects.filter((p) => p.toLowerCase().includes(q)) : projects;
        const rows =
            options.length === 0
                ? [ui.text(T("filter.none"), { size: 13, color: "text-weak", py: 8, px: 8 })]
                : options.map((p) =>
                    ui.checkbox({
                        key: `form-project-opt-${p}`,
                        text: p.split("/").pop() ?? p,
                        description: p,
                        checked: form.projects.includes(p),
                        onChange: view.Handler(() => toggleProject(p)),
                    })
                );
        // Same surface rule as the combo popovers: the popover shell does not
        // paint a background, so the content must (opaque fill + border).
        return ui.col({ w: "full", gap: 6, pad: 8, fill: "surface-1", border: "border-weak", radius: 8, shadow: "floating" }, [
            ui.field({ key: "form-project-search", editor: projectSearchEd, placeholder: T("filter.searchPlaceholder"), icon: "magnifying-glass" }),
            ui.col({ w: "full", gap: 4, maxH: 240, scrollY: true }, rows),
            ui.row({ w: "full", justify: "end" }, [
                ui.button({
                    key: "form-project-clear",
                    text: T("filter.clear"),
                    size: "small",
                    variant: "ghost",
                    disabled: form.projects.length === 0,
                    onPress: view.Handler(() => clearProjects()),
                }),
            ]),
        ]);
    }

    /* ---------- render ---------- */

    function render(view) {
        const version = `${localeId()}:${titleEd.Version()}:${contentEd.Version()}:${tagsEd.Version()}:${authorEd.Version()}:${formSig.Version()}`;
        void version; // s8: tracking guard only; Memo wrap removed (pointer-focus killer)
        return buildForm(view);
    }

    function buildForm(view) {
        const label = (text) => ui.text(text, { size: 12, color: "text-weak" });

        const titleField = ui.col({ w: "full", gap: 4 }, [
            label(T("form.title.label")),
            ui.field({ key: "form-title", editor: titleEd }),
        ]);
        const contentField = ui.col({ w: "full", gap: 4 }, [
            label(T("form.content.label")),
            ui.field({ key: "form-content", editor: contentEd, placeholder: T("form.content.placeholder"), multiline: true, h: 120 }),
        ]);
        const authorField = ui.col({ w: "full", gap: 4 }, [
            label(T("form.author.label")),
            ui.field({ key: "form-author", editor: authorEd, placeholder: T("form.author.placeholder"), readOnly: true }),
        ]);

        const categoryField = ui.col({ w: "full", gap: 4 }, [
            label(T("form.category.label")),
            ui.select({
                key: "form-category",
                value: form.category,
                options: CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) })),
                onChange: view.Handler((event) => {
                    form.category = event.value;
                    formSig.Fire();
                }),
            }),
        ]);
        const scopeField = ui.col({ w: "full", gap: 4 }, [
            label(T("form.scope.label")),
            ui.select({
                key: "form-scope",
                value: form.scope,
                options: SCOPES.map((s) => ({ value: s, label: scopeLabel(s) })),
                onChange: view.Handler((event) => {
                    const scope = event.value;
                    // When switching to `project`, seed the current session's
                    // path if no project is selected yet.
                    form.scope = scope;
                    if (scope === "project" && form.projects.length === 0) {
                        const path = (bundle.currentProjectPath() || "").trim();
                        if (path) form.projects = [path];
                    }
                    formSig.Fire();
                }),
            }),
        ]);

        const grid = ui.row({ w: "full", gap: 12, align: "start" }, [
            ui.col({ grow: 1 }, [categoryField]),
            ui.col({ grow: 1 }, [scopeField]),
        ]);

        const children = [titleField, contentField, authorField, grid];

        if (form.scope === "project") {
            const selected = form.projects.length;
            children.push(
                ui.col({ w: "full", gap: 4 }, [
                    label(T("form.project.label")),
                    ui.button({
                        key: "form-project-btn",
                        text: selected === 0 ? T("form.project.placeholder") : form.projects.map((p) => p.split("/").pop() ?? p).join(" · "),
                        size: "small",
                        variant: "outline",
                        onPress: view.Handler(() => openProjectPicker()),
                    }),
                ])
            );
        }

        children.push(
            ui.col({ w: "full", gap: 4 }, [
                label(T("form.tags.label")),
                ui.field({ key: "form-tags", editor: tagsEd, placeholder: T("form.tags.placeholder") }),
            ])
        );

        if (error !== "") {
            children.push(ui.text(error, { size: 12, color: "status-danger" }));
        }

        children.push(
            ui.row({ w: "full", gap: 8, justify: "end", mt: 4 }, [
                ui.button({
                    key: "form-cancel",
                    text: T("form.cancel"),
                    size: "small",
                    variant: "ghost",
                    onPress: view.Handler(() => closeForm()),
                }),
                ui.button({
                    key: "form-submit",
                    text: form.mode === "add" ? T("form.add") : T("form.save"),
                    size: "small",
                    variant: "contrast",
                    loading: saving,
                    disabled: saving || titleEd.Text().trim().length === 0 || contentEd.Text().trim().length === 0,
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
        renderProjectPopover,
        openAdd,
        openEdit,
        closeForm,
        onDismiss,
        dialogTitle,
    };
}

module.exports = { createNotesForm };