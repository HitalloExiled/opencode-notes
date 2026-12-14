/**
 * The global notes surface: a project-menu entry, the header pill and the
 * overlay they open.
 *
 * The menu entry is a `session.location.menu` item that opens the side panel;
 * the overlay cannot ride it because the host mounts that slot inside the
 * menu, only while the menu is open. It mounts on a `window.bottom` slot item
 * instead: a single, always-mounted instance, portaled over the window with
 * the shared `NotesBody`, so the panel and the global surface have one
 * implementation. The header pill (`session.header`) opens the overlay and
 * carries no counter (the count machinery died with the old pill).
 *
 * The overlay shell (scrim, sidebar measurement, Esc/focus/overflow) is the
 * shared `OverlayModal`: the scrim covers the whole viewport and dims the
 * sidebar area, clicking it closes the overlay, and the modal keeps filling
 * the main column. It is ours, not `ctx.ui.Dialog`.
 *
 * The overlay head also carries the injection-settings gear: a fixed dialog
 * (a sibling of the overlay, above its scrim) that edits the injection config
 * (`note_settings` in the DB, served over `NotesRpc`) — the global pinned cap,
 * the project cap with per-project overrides, the index size and the block cap.
 */

import { createSignal, For, onMount, Show, type Accessor } from "solid-js"
import { Portal } from "solid-js/web"
import { usePlugin, type ServerRef, type SessionRef } from "@opencode/plugin/gui"
import {
  ErrorBanner,
  LoadingRow,
  OverlayModal,
  ServerSelect,
  rpcErrorMessage,
  useServerSelection,
} from "opencode-shared/gui"
import { NotesRpc } from "./contract"
import type { Limits, ProjectOverride } from "./contract"
import { useT } from "./i18n"
import { NotesBody } from "./view"

const [opened, setOpened] = createSignal(false)

export const openNotesOverlay = (): void => {
  setOpened(true)
}
const close = (): void => {
  setOpened(false)
}

/**
 * The project-menu entry: a row in the location menu that opens the side panel.
 */
export function NotesMenuEntry(props: { session: SessionRef }) {
  const ctx = usePlugin()
  const t = useT()
  return (
    <ctx.ui.MenuItem
      label={t("menu.notes")}
      icon="file-document"
      onSelect={() => ctx.layout.open(`${ctx.id}:notes`, props.session)}
    />
  )
}

/**
 * The session header entry: a small pill next to the other plugins' pills in
 * the timeline title row. Opens the global overlay; carries no counter.
 */
export function NotesPill(props: { active: boolean }) {
  const ctx = usePlugin()
  const t = useT()
  return (
    <Show when={props.active}>
      <ctx.ui.Button size="small" variant="ghost-muted" onClick={openNotesOverlay}>
        {t("menu.notes")}
      </ctx.ui.Button>
    </Show>
  )
}

/**
 * The overlay mount: a `window.bottom` slot item, single and always mounted.
 * Renders nothing until the overlay opens; the portal carries it over the
 * window so the closed menu cannot take it down.
 */
export function NotesOverlayMount() {
  return (
    <Show when={opened()}>
      <Portal>
        <NotesModal onClose={close} />
      </Portal>
    </Show>
  )
}

/** The overlay: the shared shell (OverlayModal), the shared notes body and the
 *  injection-settings dialog (a sibling, so its scrim sits above the overlay's). */
function NotesModal(props: { onClose: () => void }) {
  const t = useT()
  const ctx = usePlugin()
  // Global surface: the server selector picks which server's notes.db loads.
  const selection = useServerSelection("notes")
  const [settingsOpen, setSettingsOpen] = createSignal(false)

  return (
    <>
      <OverlayModal
        ariaLabel={t("modal.title")}
        closeLabel={t("modal.close")}
        onClose={props.onClose}
        header={
          /* Canonical selector spot: overlay head left, close right — the
              same layout the plans overlay uses. No visible title; the modal
              keeps its accessible name via aria-label. */
          <div class="notes-overlay-head-left">
            <ServerSelect
              label={t("serverSelect.label")}
              selection={selection}
              fallback={t("server.fallback")}
              class="notes-server-select"
            />
            <ctx.ui.Tooltip value={t("settings.open")}>
              <ctx.ui.IconButton
                icon="settings-gear"
                label={t("settings.open")}
                variant="ghost-muted"
                size="small"
                onClick={() => setSettingsOpen(true)}
              />
            </ctx.ui.Tooltip>
          </div>
        }
      >
        <NotesBody visible={() => true} mode="modal" server={selection.server} />
      </OverlayModal>
      <Show when={settingsOpen()}>
        <NotesSettingsDialog onClose={() => setSettingsOpen(false)} server={selection.server} />
      </Show>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Injection settings dialog                                           */
/* ------------------------------------------------------------------ */

/** Floor for the block-size field, mirroring the store's `MAX_FLOOR`. */
const MAX_FLOOR = 501

/** Dialog form state: numbers stay strings while the fields are edited. */
type SettingsForm = {
  global: string
  project: string
  index: string
  max: string
  overrides: { project: string; limit: string }[]
}

/**
 * Edits the injection config over `NotesRpc` (`getLimits`/`setLimits`), bound
 * to the overlay's selected server. The four scalar caps plus the per-project
 * overrides (replaced wholesale on save). Opened from the overlay head gear;
 * the scrim click closes it, the overlay's Escape closes everything (same as
 * the note form).
 */
function NotesSettingsDialog(props: {
  onClose: () => void
  server: Accessor<ServerRef | undefined>
}) {
  const ctx = usePlugin()
  const t = useT()
  const client = () => {
    const value = props.server()
    if (!value) throw new Error(t("server.missing"))
    return value.client.rpc(NotesRpc)
  }

  const [form, setForm] = createSignal<SettingsForm>({
    global: "",
    project: "",
    index: "",
    max: "",
    overrides: [],
  })
  const [projects, setProjects] = createSignal<string[]>([])
  const [loading, setLoading] = createSignal(true)
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal("")

  // Load the saved config and the project list once, on open.
  onMount(() => {
    void (async () => {
      try {
        const limits = (await client().getLimits({})) as Limits
        setForm({
          global: String(limits.global),
          project: String(limits.project),
          index: String(limits.index),
          max: String(limits.max),
          overrides: limits.overrides.map((o) => ({ project: o.project, limit: String(o.limit) })),
        })
      } catch (e) {
        setError(rpcErrorMessage(e))
      } finally {
        setLoading(false)
      }
    })()
    ctx.client.project.list().then(
      (list) =>
        setProjects(
          list
            .map((p) => p.canonical)
            .filter(Boolean)
            .sort((a, b) => a.localeCompare(b)),
        ),
      () => setProjects([]),
    )
  })

  const parse = (raw: string): number | null => {
    const value = Number(raw)
    return raw.trim() !== "" && Number.isInteger(value) ? value : null
  }

  const handleSave = async () => {
    setError("")
    const global = parse(form().global)
    const project = parse(form().project)
    const index = parse(form().index)
    const max = parse(form().max)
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
      setError(t("settings.invalid"))
      return
    }
    const overrides: ProjectOverride[] = []
    for (const o of form().overrides) {
      if (!o.project) {
        setError(t("settings.overrides.projectRequired"))
        return
      }
      const limit = parse(o.limit)
      if (limit === null || limit < 0) {
        setError(t("settings.invalid"))
        return
      }
      overrides.push({ project: o.project, limit })
    }
    setSaving(true)
    try {
      await client().setLimits({ global, project, overrides, index, max })
      ctx.toast.show({ title: t("settings.saved"), variant: "success" })
      props.onClose()
    } catch (e) {
      setError(rpcErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const setOverride = (row: number, patch: { project?: string; limit?: string }) => {
    setForm((s) => ({
      ...s,
      overrides: s.overrides.map((o, i) => (i === row ? { ...o, ...patch } : o)),
    }))
  }

  const removeOverride = (row: number) => {
    setForm((s) => ({ ...s, overrides: s.overrides.filter((_, i) => i !== row) }))
  }

  return (
    <div
      class="notes-settings-overlay"
      onClick={(e) => {
        // Click on the dimmed backdrop (not the dialog itself) closes it.
        if (e.target === e.currentTarget) props.onClose()
      }}
    >
      <form
        class="notes-settings"
        onSubmit={(e) => {
          e.preventDefault()
          void handleSave()
        }}
      >
        <h2 class="notes-settings-title">{t("settings.title")}</h2>
        <Show when={loading()}>
          <LoadingRow label={t("loading")} />
        </Show>
        <Show when={!loading()}>
          <div class="notes-settings-grid">
            <div>
              <ctx.ui.TextInput
                label={t("settings.global.label")}
                value={form().global}
                onInput={(v) => setForm((s) => ({ ...s, global: v }))}
              />
              <span class="notes-settings-hint">{t("settings.global.hint")}</span>
            </div>
            <div>
              <ctx.ui.TextInput
                label={t("settings.project.label")}
                value={form().project}
                onInput={(v) => setForm((s) => ({ ...s, project: v }))}
              />
              <span class="notes-settings-hint">{t("settings.project.hint")}</span>
            </div>
            <div>
              <ctx.ui.TextInput
                label={t("settings.index.label")}
                value={form().index}
                onInput={(v) => setForm((s) => ({ ...s, index: v }))}
              />
              <span class="notes-settings-hint">{t("settings.index.hint")}</span>
            </div>
            <div>
              <ctx.ui.TextInput
                label={t("settings.max.label")}
                value={form().max}
                onInput={(v) => setForm((s) => ({ ...s, max: v }))}
              />
              <span class="notes-settings-hint">{t("settings.max.hint")}</span>
            </div>
          </div>

          <section class="notes-settings-overrides" aria-label={t("settings.overrides.label")}>
            <div class="notes-settings-overrides-head">
              <span class="notes-settings-section-label">{t("settings.overrides.label")}</span>
              <ctx.ui.Button
                size="small"
                variant="ghost"
                icon="plus"
                onClick={() =>
                  setForm((s) => ({ ...s, overrides: [...s.overrides, { project: "", limit: "" }] }))
                }
              >
                {t("settings.overrides.add")}
              </ctx.ui.Button>
            </div>
            <Show when={form().overrides.length === 0}>
              <span class="notes-settings-hint">{t("settings.overrides.empty")}</span>
            </Show>
            <For each={form().overrides}>
              {(o, row) => (
                <div class="notes-override-row">
                  <select
                    value={o.project}
                    onChange={(e) => setOverride(row(), { project: e.currentTarget.value })}
                    aria-label={t("settings.overrides.project")}
                  >
                    <option value="" disabled>
                      {t("settings.overrides.project")}
                    </option>
                    <For each={projects()}>
                      {(p) => <option value={p}>{p.split("/").pop() ?? p}</option>}
                    </For>
                  </select>
                  <input
                    class="notes-override-limit"
                    type="number"
                    min="0"
                    step="1"
                    value={o.limit}
                    onInput={(e) => setOverride(row(), { limit: e.currentTarget.value })}
                    aria-label={t("settings.overrides.limit")}
                  />
                  <ctx.ui.IconButton
                    icon="trash"
                    label={t("settings.overrides.remove")}
                    variant="ghost-muted"
                    size="small"
                    onClick={() => removeOverride(row())}
                  />
                </div>
              )}
            </For>
          </section>

          <Show when={error() !== ""}>
            <ErrorBanner message={error()} />
          </Show>
        </Show>
        <div class="notes-form-actions">
          <ctx.ui.Button variant="ghost" onClick={props.onClose}>
            {t("settings.cancel")}
          </ctx.ui.Button>
          <ctx.ui.Button variant="contrast" type="submit" busy={saving()} disabled={loading()}>
            {t("settings.save")}
          </ctx.ui.Button>
        </div>
      </form>
    </div>
  )
}