// Notes RPC over the new Psychoscript contract: every read/write goes to the
// bound server's notes.db through `Server.RpcAsync` (rpcId `opencode.notes`).
// A screen shows data from ONE origin (its bound server), never the desktop
// main DB. The RPC envelope is `{ input }` -> `{ output }`; RpcAsync may or may
// not unwrap `output`, so we unwrap defensively (no notes output has an
// `output` key of its own, so this is safe either way).

const RPC_ID = "opencode.notes";

/**
 * Build the notes RPC client for a surface.
 * @param {any} Server the Server service
 * @param {() => string | undefined | null} getServer the surface's bound server key
 */
function createRpc(Server, getServer) {
    /**
     * Call one RPC method against the bound server.
     * @param {string} method
     * @param {any} input
     */
    async function call(method, input) {
        const server = getServer();
        const options = server ? { server } : undefined;
        const res = await Server.RpcAsync(RPC_ID, method, input, options);
        if (!res.ok) {
            throw new Error(res.error || `notes RPC ${method} failed (HTTP ${res.status})`);
        }
        let json = res.json;
        if (json && typeof json === "object" && Object.prototype.hasOwnProperty.call(json, "output")) {
            json = json.output;
        }
        return json;
    }

    return {
        call,
        status: () => call("status", {}),
        count: () => call("count", {}),
        whoami: () => call("whoami", {}),
        list: (opts) => call("list", opts),
        view: (id) => call("view", id),
        detail: (id) => call("detail", id),
        search: (input) => call("search", input),
        add: (input) => call("add", input),
        update: (input) => call("update", input),
        confirm: (id) => call("confirm", id),
        dispute: (input) => call("dispute", input),
        retract: (input) => call("retract", input),
        pin: (id) => call("pin", id),
        unpin: (id) => call("unpin", id),
        restore: (input) => call("restore", input),
        delete: (input) => call("delete", input),
        getLimits: () => call("getLimits", {}),
        setLimits: (input) => call("setLimits", input),
    };
}

/** Human-readable message for a caught RPC error. */
function rpcErrorMessage(e) {
    if (e && typeof e.message === "string" && e.message.length > 0) return e.message;
    return String(e);
}

module.exports = { createRpc, rpcErrorMessage, RPC_ID };