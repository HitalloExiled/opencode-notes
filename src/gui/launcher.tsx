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
 */

import { createSignal, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { usePlugin, type SessionRef } from "@opencode/plugin/gui"
import { OverlayModal, ServerSelect, useServerSelection } from "opencode-shared/gui"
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

/** The overlay: the shared shell (OverlayModal) and the shared notes body. */
function NotesModal(props: { onClose: () => void }) {
  const t = useT()
  // Global surface: the server selector picks which server's notes.db loads.
  const selection = useServerSelection("notes")

  return (
    <OverlayModal
      ariaLabel={t("modal.title")}
      closeLabel={t("modal.close")}
      onClose={props.onClose}
      header={
        /* Canonical selector spot: overlay head left, close right — the
            same layout the plans overlay uses. No visible title; the modal
            keeps its accessible name via aria-label. */
        <ServerSelect
          label={t("serverSelect.label")}
          selection={selection}
          fallback={t("server.fallback")}
          class="notes-server-select"
        />
      }
    >
      <NotesBody visible={() => true} mode="modal" server={selection.server} />
    </OverlayModal>
  )
}
