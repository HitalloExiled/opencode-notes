/**
 * Notes server-side RPC: the GUI data layer served over `ctx.rpc`, so any
 * window reads/writes the notes.db of the server its session is routed to.
 * The handlers are the shared `api.ts` ones; `status` additionally reports the
 * server-process identity (pid/hostname/app version/db path) that the GUI chip
 * shows.
 */

import type { Plugin } from "@opencode/plugin"
import type { RpcHandlers } from "@opencode/plugin/promise/rpc"
import { hostname } from "node:os"
import { NotesRpc } from "./gui/contract.js"
import { createNotesApi, type NotesApiDeps } from "./gui/api.js"
import { notesDbPath } from "./store.js"

type Ctx = Plugin.Context

export function createNotesRpcHandlers(ctx: Ctx, deps: NotesApiDeps = {}): RpcHandlers<typeof NotesRpc> {
  const api = createNotesApi(deps)
  return {
    ...api,
    status: async () => ({
      ...(await api.status()),
      server: {
        pid: process.pid,
        hostname: hostname(),
        appVersion: ctx.app.version,
        dbPath: notesDbPath(),
      },
    }),
  }
}