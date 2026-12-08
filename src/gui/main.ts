/**
 * Notes GUI — main-process IPC provider (the `notes` bridge).
 *
 * The handlers themselves live in `api.ts` and are shared with the server-side
 * RPC (`../rpc.ts`); this module only exposes them through `ctx.provide` for
 * the desktop main process.
 */

import type { MainContext } from "@opencode/plugin/gui/main"
import { NotesApi } from "./contract"
import { createNotesApi } from "./api"

export function main(ctx: MainContext): void {
  ctx.provide(NotesApi, createNotesApi())
}