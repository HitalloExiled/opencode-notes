/**
 * Notes RPC over the Psychoscript contract: every read/write goes to the
 * bound server's notes.db through `Server.RpcAsync` (rpcId `opencode.notes`).
 * A screen shows data from ONE origin (its bound server), never the desktop
 * main DB. The RPC envelope is `{ input }` -> `{ output }`; RpcAsync may or may
 * not unwrap `output`, so we unwrap defensively (no notes output has an
 * `output` key of its own, so this is safe either way).
 *
 * ESM source bundled by esbuild into gui/dist/init.js; the Psychoscript VM loads
 * only that bundle, so plain ESM exports are fine (no `export =`, no IIFE).
 */

export const RPC_ID = "opencode.notes";

/**
 * Build the notes RPC client for a surface.
 * @param Server the Server service
 * @param getServer the surface's bound server key
 */
export function createRpc(
  Server: ServerService,
  getServer: () => string | undefined | null,
): NotesRpcClient {
  /**
   * Call one RPC method against the bound server.
   */
  async function call(method: string, input?: unknown): Promise<unknown> {
    const server = getServer();
    const options = server ? { server } : undefined;
    const res = await Server.RpcAsync(RPC_ID, method, input, options);
    if (!res.ok) {
      throw new Error(res.error || `notes RPC ${method} failed (HTTP ${res.status})`);
    }
    let json: unknown = res.json;
    if (json && typeof json === "object" && Object.prototype.hasOwnProperty.call(json, "output")) {
      json = (json as { output: unknown }).output;
    }
    return json;
  }

  return {
    call,
    status: () => call("status", {}) as Promise<Status>,
    count: () => call("count", {}) as Promise<number>,
    whoami: () => call("whoami", {}) as Promise<string>,
    list: (opts) => call("list", opts) as Promise<Note[]>,
    view: (id) => call("view", id) as Promise<Note | undefined>,
    detail: (id) => call("detail", id) as Promise<NoteDetail | undefined>,
    search: (input) => call("search", input) as Promise<Note[]>,
    add: (input) => call("add", input) as Promise<NoteResult>,
    update: (input) => call("update", input) as Promise<NoteResult>,
    confirm: (id) => call("confirm", id) as Promise<NoteResult>,
    dispute: (input) => call("dispute", input) as Promise<NoteResult>,
    retract: (input) => call("retract", input) as Promise<NoteResult>,
    pin: (id) => call("pin", id) as Promise<NoteResult>,
    unpin: (id) => call("unpin", id) as Promise<NoteResult>,
    restore: (input) => call("restore", input) as Promise<NoteResult>,
    delete: (input) => call("delete", input) as Promise<NoteResult>,
    getLimits: () => call("getLimits", {}) as Promise<Limits>,
    setLimits: (input) => call("setLimits", input) as Promise<Limits>,
  };
}

/** Human-readable message for a caught RPC error. */
export function rpcErrorMessage(e: unknown): string {
  if (e && typeof e === "object") {
    const message = (e as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return String(e);
}