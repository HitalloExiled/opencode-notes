/**
 * Server-side RPC tests: the handlers serve the shared api layer over RPC and
 * report the server-process block in `status`. The store is injected via
 * `openStoreAt` into a throwaway database, so the test is hermetic — it never
 * touches `$NOTES_DB` nor the process-wide store cache (which other test
 * files may have opened read-only).
 */

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { createNotesRpcHandlers } from "../src/server/rpc.js"
import { openStoreAt, type Store } from "../src/server/store.js"
import type { NotesApiImpl } from "../src/server/api.js"

const ctx = { app: { version: "0.0.0-test" } } as unknown as Plugin.Context

let dir: string
let store: Store

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "notes-rpc-"))
  store = await openStoreAt(join(dir, "notes.db"))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const handlers = (): NotesApiImpl =>
  createNotesRpcHandlers(ctx, { getStore: async () => ({ store, reason: "" }) }) as unknown as NotesApiImpl

test("status reports the server block of the process that answers", async () => {
  const status = await handlers().status()
  expect(status.driver).toBe("sqlite")
  expect(status.server?.pid).toBe(process.pid)
  expect(status.server?.appVersion).toBe("0.0.0-test")
  expect(typeof status.server?.dbPath).toBe("string")
  expect((status.server?.dbPath ?? "").length).toBeGreaterThan(0)
})

test("writes land in the server's notes.db and read back over RPC", async () => {
  const api = handlers()
  const added = await api.add({
    category: "problem",
    title: "rpc roundtrip",
    content: "Symptom: s\nCause: c\nSolution: ok",
    scope: "machine",
  })
  if (!added.ok) throw new Error(added.error)
  const id = added.note?.id
  if (id === undefined) throw new Error("no note id")
  expect(await api.count()).toBe(1)
  const confirmed = await api.confirm(id)
  if (!confirmed.ok) throw new Error(confirmed.error)
  const listed = await api.list({})
  expect(listed[0]?.title).toBe("rpc roundtrip")
  const detail = await api.detail(id)
  expect(detail?.note.id).toBe(id)
})

test("getLimits returns the defaults and setLimits round-trips the whole config", async () => {
  const api = handlers()
  expect(await api.getLimits()).toEqual({ global: 12, project: 12, overrides: [], index: 6, max: 6000 })
  const saved = await api.setLimits({
    global: 5,
    project: 8,
    overrides: [{ project: "/some/path/agent-toolbelt", limit: 3 }],
    index: 2,
    max: 1200,
  })
  expect(saved).toEqual({
    global: 5,
    project: 8,
    overrides: [{ project: "/some/path/agent-toolbelt", limit: 3 }],
    index: 2,
    max: 1200,
  })
  expect(await api.getLimits()).toEqual(saved)
})

test("setLimits rejects an invalid value and keeps the saved config", async () => {
  const api = handlers()
  const saved = await api.setLimits({ global: 5, project: 8, overrides: [], index: 2, max: 1200 })
  let thrown: unknown
  try {
    await api.setLimits({ global: 5, project: 8, overrides: [], index: 2, max: 100 })
  } catch (e) {
    thrown = e
  }
  expect(thrown).toBeInstanceOf(Error)
  expect((thrown as Error).message).toContain("inválido")
  expect(await api.getLimits()).toEqual(saved)
})