/**
 * Notes GUI — the add/edit form, one dialog shared by the side panel and the
 * global overlay. Psychoscript port of the form half of the SolidJS view.
 *
 * Reactivity: the non-text state (scope, projects, saving, error) lives in a
 * closure and fires `formSig`; the text fields are host-owned Editors whose
 * Version() is read in the render memo, so typing redraws without wiring.
 *
 * ESM source bundled by esbuild into gui/dist/init.js; the view/input types are
 * ambient (types.d.ts).
 */

import { button, checkbox, col, field, row, select, text } from "@opencode/ui";

import { rpcErrorMessage } from "./rpc";

// `value` stays in English (it is the data written to the DB and read by the
// notes tools). Display text lives in the locale catalogs (`category.<value>`).
const CATEGORIES: string[] = ["problem", "decision", "config", "snippet", "architecture", "user", "general"];
const SCOPES: string[] = ["all", "machine", "project"];

/** The form's editable state (mode/add-or-edit plus the field values). */
type FormState = {
  mode: "add" | "edit";
  id: number | null;
  category: string;
  title: string;
  content: string;
  tags: string;
  author: string;
  scope: string;
  projects: string[];
};

function defaultForm(): FormState {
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
 * @param bundle the dependency bundle (init.ts wires it).
 */
export function createNotesForm(bundle: NotesFormDeps): NotesForm {
  const ctx = bundle.ctx;
  const { I18n, Dialog, Popover } = ctx.services;

  const T: TFunc = (key, args) => I18n.T(key, args);
  const localeId = (): string => I18n.Locale().id;

  // Host-owned editors: the same fields survive a hot reload.
  const titleEd = ctx.CreateEditor("");
  const contentEd = ctx.CreateEditor("");
  const tagsEd = ctx.CreateEditor("");
  const authorEd = ctx.CreateEditor("");
  const projectSearchEd = ctx.CreateEditor("");

  const formSig = ctx.CreateSignal();

  let form = defaultForm();
  let origin: FormOrigin = "panel"; // which surface opened the form
  let saving = false;
  let error = "";

  function categoryLabel(v: string): string {
    const t = T(`category.${v}`, undefined);
    return t === `category.${v}` ? v : t;
  }
  const scopeLabel = (s: string): string => T(s === "all" ? "scopeAll" : s === "machine" ? "scopeMachine" : "scopeProject");

  function originBody(): NotesBody {
    return origin === "modal" ? bundle.overlayBody : bundle.panelBody;
  }

  /** The dialog's heading for the current mode (init registers it with this). */
  function dialogTitle(): string {
    return form.mode === "add" ? T("form.overlay.add") : T("form.overlay.edit");
  }

  function seedEditors(): void {
    titleEd.SetText(form.title);
    contentEd.SetText(form.content);
    tagsEd.SetText(form.tags);
    authorEd.SetText(form.author);
    projectSearchEd.SetText("");
  }

  /** Resolve the OS user and open the form pre-filled for a new note. */
  async function openAdd(who: FormOrigin): Promise<void> {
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
  function openEdit(note: Note, who: FormOrigin): void {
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
  function closeForm(): void {
    if (origin === "modal") Dialog.Open("overlay");
    else Dialog.Close();
  }

  /** Esc / click outside: same as Cancel. */
  function onDismiss(): void {
    closeForm();
  }

  async function save(): Promise<void> {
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
              id: form.id!,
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

  function openProjectPicker(): void {
    projectSearchEd.SetText("");
    Popover.Open({
      id: "form-project",
      anchorKey: "form-project-btn",
      triggerKey: "form-project-btn",
    });
  }

  function toggleProject(path: string): void {
    form.projects = form.projects.includes(path)
      ? form.projects.filter((p) => p !== path)
      : [...form.projects, path];
    formSig.Fire();
  }

  function clearProjects(): void {
    form.projects = [];
    formSig.Fire();
  }

  /** Render the project picker popover (search + checkboxes + clear). */
  function renderProjectPopover(view: View): UiNode {
    const version = `${localeId()}:${projectSearchEd.Version()}:${formSig.Version()}`;
    void version; // s8: tracking guard only; Memo wrap removed (pointer-focus killer)
    return buildProjectPopover(view);
  }

  function buildProjectPopover(view: View): UiNode {
    const projects = originBody().getProjects();
    const q = projectSearchEd.Text().trim().toLowerCase();
    const options = q ? projects.filter((p) => p.toLowerCase().includes(q)) : projects;
    const rows =
      options.length === 0
        ? [text(T("filter.none"), { size: 13, color: "text-weak", py: 8, px: 8 })]
        : options.map((p) =>
            checkbox({
              key: `form-project-opt-${p}`,
              text: p.split("/").pop() ?? p,
              description: p,
              checked: form.projects.includes(p),
              onChange: view.Handler(() => toggleProject(p)),
            }),
          );
    // Same surface rule as the combo popovers: the popover shell does not
    // paint a background, so the content must (opaque fill + border).
    return col({ w: "full", gap: 6, pad: 8, fill: "surface-1", border: "border-weak", radius: 8, shadow: "floating" }, [
      field({ key: "form-project-search", editor: projectSearchEd, placeholder: T("filter.searchPlaceholder"), icon: "magnifying-glass" }),
      col({ w: "full", gap: 4, maxH: 240, scrollY: true }, rows),
      row({ w: "full", justify: "end" }, [
        button({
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

  function render(view: View): UiNode {
    const version = `${localeId()}:${titleEd.Version()}:${contentEd.Version()}:${tagsEd.Version()}:${authorEd.Version()}:${formSig.Version()}`;
    void version; // s8: tracking guard only; Memo wrap removed (pointer-focus killer)
    return buildForm(view);
  }

  function buildForm(view: View): UiNode {
    const label = (content: string): UiNode => text(content, { size: 12, color: "text-weak" });

    const titleField = col({ w: "full", gap: 4 }, [
      label(T("form.title.label")),
      field({ key: "form-title", editor: titleEd }),
    ]);
    const contentField = col({ w: "full", gap: 4 }, [
      label(T("form.content.label")),
      field({ key: "form-content", editor: contentEd, placeholder: T("form.content.placeholder"), multiline: true, h: 120 }),
    ]);
    const authorField = col({ w: "full", gap: 4 }, [
      label(T("form.author.label")),
      field({ key: "form-author", editor: authorEd, placeholder: T("form.author.placeholder"), readOnly: true }),
    ]);

    const categoryField = col({ w: "full", gap: 4 }, [
      label(T("form.category.label")),
      select({
        key: "form-category",
        value: form.category,
        options: CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) })),
        onChange: view.Handler((event) => {
          form.category = event.value ?? form.category;
          formSig.Fire();
        }),
      }),
    ]);
    const scopeField = col({ w: "full", gap: 4 }, [
      label(T("form.scope.label")),
      select({
        key: "form-scope",
        value: form.scope,
        options: SCOPES.map((s) => ({ value: s, label: scopeLabel(s) })),
        onChange: view.Handler((event) => {
          const scope = event.value ?? form.scope;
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

    const grid = row({ w: "full", gap: 12, align: "start" }, [
      col({ grow: 1 }, [categoryField]),
      col({ grow: 1 }, [scopeField]),
    ]);

    const children: UiNode[] = [titleField, contentField, authorField, grid];

    if (form.scope === "project") {
      const selected = form.projects.length;
      children.push(
        col({ w: "full", gap: 4 }, [
          label(T("form.project.label")),
          button({
            key: "form-project-btn",
            text: selected === 0 ? T("form.project.placeholder") : form.projects.map((p) => p.split("/").pop() ?? p).join(" · "),
            size: "small",
            variant: "outline",
            onPress: view.Handler(() => openProjectPicker()),
          }),
        ]),
      );
    }

    children.push(
      col({ w: "full", gap: 4 }, [
        label(T("form.tags.label")),
        field({ key: "form-tags", editor: tagsEd, placeholder: T("form.tags.placeholder") }),
      ]),
    );

    if (error !== "") {
      children.push(text(error, { size: 12, color: "status-danger" }));
    }

    children.push(
      row({ w: "full", gap: 8, justify: "end", mt: 4 }, [
        button({
          key: "form-cancel",
          text: T("form.cancel"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => closeForm()),
        }),
        button({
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
      ]),
    );

    return col({ w: "full", gap: 12 }, children);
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