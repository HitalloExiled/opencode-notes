/**
 * Window-side registration for the Notes side panel.
 *
 * Registers:
 *  - a removable "Notes" tab in the session's side region (`Panel`),
 *  - a command palette / keybind / slash entry (`Command`),
 *  - a "+ / New tab" menu entry (`MenuItem`),
 *  - a project/location menu entry (`session.location.menu` slot) that opens
 *    the side panel tab, and a header pill (`session.header` slot) that opens
 *    the global overlay, which mounts on `window.bottom` (the menu slot
 *    unmounts when the menu closes, so the overlay cannot ride the entry).
 */

import { createMemo } from "solid-js"
import type {
  Panel as PanelType,
  PanelTab,
  SessionPanelMenuItem,
  SetupContext,
} from "@opencode/plugin/gui"
import { Command, MenuItem, Panel, Slot } from "@opencode/plugin/gui"
import { NotesMenuEntry, NotesOverlayMount, NotesPill } from "./launcher"
import { NotesView } from "./view"

export const openNotesId = "notes"

export function setup(ctx: SetupContext<never>): () => void {
  const text = (pt: string, en: string): string =>
    (ctx.locale.locale() ?? "").toLowerCase().startsWith("pt") ? pt : en

  // The host reads the label per session switch; the memo follows the locale.
  const notesTab = createMemo<PanelTab>(() => ({
    id: openNotesId,
    title: text("Notas", "Notes"),
  }))

  // Explicit `PanelType` annotation: stops string literals (`region`) from
  // widening to `string` during inferred return-type checking.
  const notesPanel: PanelType = {
    id: openNotesId,
    region: "side",
    list: () => [notesTab()],
    render: () => <NotesView />,
  }
  ctx.add(Panel, () => notesPanel)

  ctx.add(Command, () => ({
    id: "open",
    title: text("Abrir Notas", "Open Notes"),
    description: text(
      "Abre a aba de Notas no painel lateral",
      "Opens the Notes tab in the side panel"
    ),
    bind: "mod+shift+n",
    group: "general",
    run: () => {
      const session = ctx.sessions.current()
      if (session) {
        ctx.layout.open(`${ctx.id}:${openNotesId}`, session)
      }
    },
  }))

  // The entry is an item in the project/location menu (the host mounts that
  // slot inside the menu, only while it is open); it opens the side panel.
  // The overlay mounts separately on window.bottom — a single, always-mounted
  // instance — and the header pill below is what opens it.
  ctx.add(Slot, {
    at: "session.location.menu",
    render: (input) => <NotesMenuEntry session={input.session} />,
  })

  // The header entry is a pill in the timeline's title row (session.header);
  // it opens the global overlay, without a counter.
  ctx.add(Slot, {
    at: "session.header",
    order: -5,
    render: (input) => <NotesPill active={input.active} />,
  })

  ctx.add(Slot, {
    at: "window.bottom",
    render: () => <NotesOverlayMount />,
  })

  ctx.add(MenuItem, (): SessionPanelMenuItem => ({
    menu: "session.panel",
    id: "notes",
    // Native panel actions use orders 10-30; plugin tabs go after them.
    order: 41,
    title: text("Notas", "Notes"),
    icon: "file-document",
    run: () => {
      const session = ctx.sessions.current()
      if (session) {
        ctx.layout.open(`${ctx.id}:${openNotesId}`, session)
      }
    },
  }))

  return () => undefined
}
