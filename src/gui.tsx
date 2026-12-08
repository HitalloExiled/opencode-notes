/**
 * Notes GUI — the `./gui-experimental` entry.
 *
 * `setup` runs in the renderer: it registers the "Notes" side-panel tab, the
 * command palette / keybind entry and the "+ / New tab" menu entry. The data
 * goes over the server's `NotesRpc` (panel binds to the routed session's
 * server, the overlay to the selected server); there is no desktop-main IPC.
 */

import { Plugin } from "@opencode/plugin/gui"
import { setup } from "./gui/setup"

const definition = Plugin.define({
  stores: {},
  setup,
})

export default definition
export type Definition = typeof definition