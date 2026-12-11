/**
 * The global notes surface: a project-menu entry and the overlay it opens.
 *
 * The entry is a `session.location.menu` item — the host mounts that slot
 * inside the project/location menu, only while the menu is open — so the
 * overlay cannot ride it. It mounts on a `window.bottom` slot item instead:
 * a single, always-mounted instance, portaled over the window with the shared
 * `NotesBody`, so the panel and the global surface have one implementation.
 * The entry shows no counter (the count machinery died with the old pill).
 *
 * The overlay is ours, not `ctx.ui.Dialog`: the host caps dialogs at 980×600,
 * while this one uses the window height minus 40px. Esc, outside click, focus
 * and scroll lock are handled here, following the panel editor's overlay.
 */

import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { usePlugin } from "@opencode/plugin/gui"
import { ServerSelect, useServerSelection } from "opencode-shared/gui"
import { useT } from "./i18n"
import { NotesBody } from "./view"
import launcherCss from "./launcher.scss?inline"

const CSS = launcherCss

const [opened, setOpened] = createSignal(false)

export const openNotesOverlay = (): void => {
  setOpened(true)
}
const close = (): void => {
  setOpened(false)
}

/**
 * The project-menu entry: a row in the location menu that opens the overlay.
 */
export function NotesMenuEntry() {
  const ctx = usePlugin()
  const t = useT()
  return (
    <ctx.ui.MenuItem label={t("menu.notes")} icon="file-document" onSelect={openNotesOverlay} />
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
        <style>{CSS}</style>
        <NotesModal onClose={close} />
      </Portal>
    </Show>
  )
}

/** The overlay shell: scrim, header, and the shared notes body. */
function NotesModal(props: { onClose: () => void }) {
  const ctx = usePlugin()
  const t = useT()
  // Global surface: the server selector picks which server's notes.db loads.
  const selection = useServerSelection("notes")
  let panel: HTMLDivElement | undefined
  let previous: Element | null = null

  onMount(() => {
    previous = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    // Focus the list itself (not the shell) so Home/End/PageUp/PageDown work
    // without a click.
    const list = panel?.querySelector(".os-scroll")
    if (list instanceof HTMLElement) list.focus()
    else panel?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      props.onClose()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      window.removeEventListener("keydown", onKey)
      document.body.style.overflow = overflow
      if (previous instanceof HTMLElement) previous.focus()
    })
  })

  // Keep Tab inside the overlay; the panel itself takes focus first.
  const trapTab = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || !panel) return
    const focusables = panel.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
    const first = focusables[0]
    if (!first) {
      event.preventDefault()
      return
    }
    const last = focusables[focusables.length - 1]!
    const current = document.activeElement
    if (event.shiftKey && (current === first || current === panel)) {
      event.preventDefault()
      last.focus()
      return
    }
    if (!event.shiftKey && current === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div class="notes-modal-scrim" onClick={() => props.onClose()}>
      <div
        ref={panel}
        class="notes-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("modal.title")}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={trapTab}
      >
        <div class="notes-modal-head">
          {/* Canonical selector spot: overlay head left, close right — the
              same layout the plans overlay uses. No visible title; the modal
              keeps its accessible name via aria-label. */}
          <ServerSelect
            label={t("serverSelect.label")}
            selection={selection}
            fallback={t("server.fallback")}
            class="notes-server-select"
          />
          <ctx.ui.IconButton icon="close" label={t("modal.close")} onClick={() => props.onClose()} />
        </div>
        <div class="notes-modal-body">
          <NotesBody visible={() => true} mode="modal" server={selection.server} />
        </div>
      </div>
    </div>
  )
}
