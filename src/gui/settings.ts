/**
 * Notes GUI — the injection-settings dialog. Psychoscript port of the settings
 * dialog: the four scalar caps plus the per-project overrides, edited wholesale
 * over `getLimits`/`setLimits` against the overlay's bound server.
 *
 * Reactivity: the four scalar editors are host-owned (Version() in the memo);
 * override rows are plain objects with a per-row limit editor, created at
 * runtime (they are ephemeral — no hot-reload identity needed).
 *
 * ESM source bundled by esbuild into gui/dist/init.js; the view/input types are
 * ambient (types.d.ts).
 */

import { button, box, col, field, iconButton, loader, row, select, text } from "@opencode/ui";

import { createRpc, rpcErrorMessage } from "./rpc";

/** Floor for the block-size field, mirroring the store's `MAX_FLOOR`. */
export const MAX_FLOOR = 501;

/** One override row: the project path plus its live limit editor. */
type OverrideRow = {
  project: string;
  limitEd: Editor;
};

/**
 * Build the injection-settings dialog.
 * @param bundle the dependency bundle (init.ts wires it).
 */
export function createNotesSettings(bundle: NotesSettingsDeps): NotesSettings {
  const ctx = bundle.ctx;
  const { I18n, Dialog, Toast, Server } = ctx.services;

  const T: TFunc = (key, args) => I18n.T(key, args);
  const localeId = (): string => I18n.Locale().id;

  const api = createRpc(Server, bundle.getServer);

  // The four scalar caps; numbers stay strings while the fields are edited.
  const globalEd = ctx.CreateEditor("");
  const projectEd = ctx.CreateEditor("");
  const indexEd = ctx.CreateEditor("");
  const maxEd = ctx.CreateEditor("");

  const settingsSig = ctx.CreateSignal();

  let overrides: OverrideRow[] = [];
  let projects: string[] = [];
  let loading = true;
  let saving = false;
  let error = "";

  /** Load the saved config and the project list (called when the dialog opens). */
  async function load(): Promise<void> {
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
          ? (res.json as Array<{ canonical?: string }>)
              .map((p) => p.canonical)
              .filter((p): p is string => Boolean(p))
              .sort((a, b) => a.localeCompare(b))
          : [];
    } catch {
      projects = [];
    }
    settingsSig.Fire();
  }

  const parse = (raw: string): number | null => {
    const value = Number(raw);
    return raw.trim() !== "" && Number.isInteger(value) ? value : null;
  };

  function addOverride(): void {
    overrides = [...overrides, { project: "", limitEd: ctx.CreateEditor("") }];
    settingsSig.Fire();
  }

  function setOverrideProject(row: number, project: string): void {
    overrides = overrides.map((o, i) => (i === row ? { ...o, project } : o));
    settingsSig.Fire();
  }

  function removeOverride(row: number): void {
    overrides = overrides.filter((_, i) => i !== row);
    settingsSig.Fire();
  }

  /** Esc / click outside: back to the overlay, like Cancel. */
  function onDismiss(): void {
    bundle.onClosed();
  }

  async function save(): Promise<void> {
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
    const rows: ProjectOverride[] = [];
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

  function render(view: View): UiNode | null {
    const limitVersions = overrides.map((o) => o.limitEd.Version()).join(",");
    const version = `${localeId()}:${globalEd.Version()}:${projectEd.Version()}:${indexEd.Version()}:${maxEd.Version()}:${limitVersions}:${settingsSig.Version()}`;
    return view.Memo("notes-settings", version, () => buildSettings(view));
  }

  function buildSettings(view: View): UiNode {
    const label = (content: string): UiNode => text(content, { size: 12, color: "text-weak" });
    const hint = (content: string): UiNode => text(content, { size: 11, color: "text-faint" });

    const scalar = (key: string, ed: Editor, labelKey: string, hintKey: string): UiNode =>
      col({ grow: 1, gap: 4 }, [
        label(T(labelKey)),
        field({ key, editor: ed }),
        hint(T(hintKey)),
      ]);

    const children: UiNode[] = [];

    if (loading) {
      children.push(
        row({ w: "full", gap: 8, align: "center", py: 12 }, [
          loader({ size: 14 }),
          text(T("loading"), { size: 13, color: "text-weak" }),
        ]),
      );
    } else {
      children.push(
        row({ w: "full", gap: 12, align: "start" }, [
          scalar("settings-global", globalEd, "settings.global.label", "settings.global.hint"),
          scalar("settings-project", projectEd, "settings.project.label", "settings.project.hint"),
        ]),
      );
      children.push(
        row({ w: "full", gap: 12, align: "start" }, [
          scalar("settings-index", indexEd, "settings.index.label", "settings.index.hint"),
          scalar("settings-max", maxEd, "settings.max.label", "settings.max.hint"),
        ]),
      );

      // Per-project overrides. (The map param is `idx`, NOT `row` — a param
      // named `row` would shadow the imported `row` builder.)
      const overrideRows =
        overrides.length === 0
          ? [hint(T("settings.overrides.empty"))]
          : overrides.map((o, idx) =>
              row({ w: "full", gap: 8, align: "center" }, [
                select({
                  key: `override-project-${idx}`,
                  value: o.project,
                  placeholder: T("settings.overrides.project"),
                  options: projects.map((p) => ({ value: p, label: p.split("/").pop() ?? p })),
                  grow: 1,
                  onChange: view.Handler((event) => setOverrideProject(idx, event.value ?? "")),
                }),
                field({
                  key: `override-limit-${idx}`,
                  editor: o.limitEd,
                  w: 100,
                  placeholder: T("settings.overrides.limit"),
                }),
                iconButton({
                  key: `override-remove-${idx}`,
                  icon: "trash",
                  label: T("settings.overrides.remove"),
                  variant: "ghost-muted",
                  size: "small",
                  onPress: view.Handler(() => removeOverride(idx)),
                }),
              ]),
            );
      children.push(
        col({ w: "full", gap: 8 }, [
          row({ w: "full", gap: 8, align: "center" }, [
            text(T("settings.overrides.label"), { size: 13, weight: "semibold", color: "text-strong" }),
            box({ grow: 1 }),
            button({
              key: "override-add",
              text: T("settings.overrides.add"),
              icon: "plus",
              size: "small",
              variant: "ghost",
              onPress: view.Handler(() => addOverride()),
            }),
          ]),
          ...overrideRows,
        ]),
      );

      if (error !== "") {
        children.push(text(error, { size: 12, color: "status-danger" }));
      }
    }

    children.push(
      row({ w: "full", gap: 8, justify: "end", mt: 4 }, [
        button({
          key: "settings-cancel",
          text: T("settings.cancel"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => onDismiss()),
        }),
        button({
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
      ]),
    );

    return col({ w: "full", gap: 12 }, children);
  }

  return {
    render,
    load,
    onDismiss,
  };
}