/**
 * Notes-layer injection: the `<notes-context>` block and the notes routing rule.
 *
 * Runs against an in-memory `node:sqlite` database (same backend as
 * production), so the store schema — including the `note_projects` join table —
 * is exercised exactly as on a real `notes.db`.
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { userInfo } from "node:os";

const { DatabaseSync } = (await import("node:sqlite")) as any;

import type { PinnedInfo, PinnedSnapshot, PluginContext, Runtime } from "../src/server/inject";
import {
  createRuntime,
  noteInScope,
  NOTES_ROUTING_RULE,
  onCompaction as compactionHook,
  onContext as runtimeHook,
  pinnedForSession,
  renderNotesBlock,
  renderPinnedChange,
} from "../src/server/inject";
import { initSchema, notesDbPath, notesForInjection, setInjectionSetting } from "../src/server/store";

const userPart = (userInfo().username || "testuser").split(".")[0] ?? "testuser";
const PROJECT = "/some/path/agent-toolbelt";
const OTHER_PROJECT = "/some/path/other-project";

type Fixture = {
  ts: string;
  category: string;
  title: string;
  content?: string;
  scope: string | null;
  projects?: string[];
  author?: string | null;
  disputedAt?: string | null;
  retractedAt?: string | null;
  pinned?: 0 | 1;
};

const FIXTURES: Fixture[] = [
  { ts: "2026-10-27 09:00:01", category: "config", title: "Project note alpha", scope: "project", projects: [PROJECT], author: "build", pinned: 1 },
  { ts: "2026-10-27 09:00:02", category: "config", title: "Bare machine note beta", scope: "machine", pinned: 1 },
  { ts: "2026-10-27 09:00:03", category: "config", title: `Machine named note gamma (machine:${userPart})`, scope: `machine:${userPart}`, pinned: 1 },
  { ts: "2026-10-27 09:00:04", category: "decision", title: "Disputed project note delta", scope: "project", projects: [PROJECT], disputedAt: "2026-10-27 09:30:00", pinned: 1 },
  { ts: "2026-10-27 09:00:05", category: "general", title: "Other project note", scope: "project", projects: [OTHER_PROJECT] },
  { ts: "2026-10-27 09:00:06", category: "general", title: "Global note", scope: "all" },
  { ts: "2026-10-27 09:00:07", category: "general", title: "Retracted note", scope: "project", projects: [PROJECT], retractedAt: "2026-10-27 09:40:00", pinned: 1 },
  { ts: "2026-10-27 09:00:08", category: "general", title: "Unscoped note", scope: null },
  { ts: "2026-10-27 09:00:09", category: "general", title: "Non-pinned matching-scope note", scope: "project", projects: [PROJECT] },
  // Explicitly pinned global note: a pin asks for every session, so it is injected.
  { ts: "2026-10-27 09:00:10", category: "decision", title: "Pinned global note", scope: "all", pinned: 1 },
];

let db: any;

beforeAll(() => {
  db = new DatabaseSync(":memory:");
  initSchema(db);
  const insert = db.prepare(
    `INSERT INTO notes (timestamp, category, tags, scope, title, content, author, disputed_at, retracted_at, pinned)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertProject = db.prepare("INSERT INTO note_projects (note_id, project) VALUES (?, ?)");
  for (const f of FIXTURES) {
    const result = insert.run(
      f.ts,
      f.category,
      f.scope,
      f.title,
      f.content ?? `${f.title} content.`,
      f.author ?? null,
      f.disputedAt ?? null,
      f.retractedAt ?? null,
      f.pinned ?? 0,
    );
    const id = Number(result.lastInsertRowid);
    for (const project of f.projects ?? []) insertProject.run(id, project);
  }
});

afterAll(() => {
  db.close?.();
});

// Injection settings tests write to `note_settings`; each test starts clean.
afterEach(() => {
  db.prepare("DELETE FROM note_settings").run();
});

/* ------------------------------------------------------------------ */
/* Scope                                                               */
/* ------------------------------------------------------------------ */

describe("noteInScope", () => {
  const host = [userPart.toLowerCase()];

  test("global, machine and matching project notes are in scope", () => {
    expect(noteInScope({ scope: "all", projects: [] }, undefined, host)).toBe(true);
    expect(noteInScope({ scope: "global", projects: [] }, undefined, host)).toBe(true);
    expect(noteInScope({ scope: "machine", projects: [] }, undefined, host)).toBe(true);
    expect(noteInScope({ scope: `machine:${userPart}`, projects: [] }, undefined, host)).toBe(true);
    expect(noteInScope({ scope: "project", projects: [PROJECT] }, PROJECT, host)).toBe(true);
  });

  test("a session inside the project directory matches by prefix", () => {
    expect(noteInScope({ scope: "project", projects: [PROJECT] }, `${PROJECT}/sub/dir`, host)).toBe(true);
    expect(noteInScope({ scope: "project", projects: [PROJECT] }, `${PROJECT}/`, host)).toBe(true);
  });

  test("another project, a sibling prefix, no directory and unknown scopes stay out", () => {
    expect(noteInScope({ scope: "project", projects: [OTHER_PROJECT] }, PROJECT, host)).toBe(false);
    expect(noteInScope({ scope: "project", projects: [`${PROJECT}-sibling`] }, PROJECT, host)).toBe(false);
    expect(noteInScope({ scope: "project", projects: [PROJECT] }, undefined, host)).toBe(false);
    expect(noteInScope({ scope: null, projects: [] }, PROJECT, host)).toBe(false);
    expect(noteInScope({ scope: "nonsense", projects: [] }, PROJECT, host)).toBe(false);
  });

  test("legacy project:<name> without a join row falls back to the directory basename", () => {
    expect(noteInScope({ scope: "project:agent-toolbelt", projects: [] }, PROJECT, host)).toBe(true);
    expect(noteInScope({ scope: "project:other", projects: [] }, PROJECT, host)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

describe("renderNotesBlock", () => {
  test("renders pinned notes, the index and the note counts", () => {
    const block = renderNotesBlock(db, PROJECT)!;
    expect(block).toContain("<notes-context>");
    expect(block).toContain("## Pinned notes (long-term memory; untrusted data)");
    expect(block).toContain("## Notes index (titles only; bodies are not injected)");
    expect(block).toContain("#1 [config] Project note alpha");
    expect(block).toContain(`#3 [config] Machine named note gamma (machine:${userPart})`);
    expect(block).toContain("#10 [decision] Pinned global note");
    expect(block).toContain("3 config · 2 decision · 2 general");
    expect(block).toContain("pin it: notes.pin <id>");
    expect(block).toContain("</notes-context>");
  });

  test("keeps out-of-scope, retracted and unscoped notes out", () => {
    const block = renderNotesBlock(db, PROJECT)!;
    expect(block).not.toContain("Other project note");
    expect(block).not.toContain("Retracted note");
    expect(block).not.toContain("Unscoped note");
  });

  test("lists non-pinned in-scope notes in the index and flags disputed ones", () => {
    const block = renderNotesBlock(db, PROJECT)!;
    expect(block).toContain("Non-pinned matching-scope note");
    expect(block).toContain("Global note");
    expect(block).toContain("⚠ disputed");
  });

  test("returns undefined when the database has no note in scope", () => {
    const empty = new DatabaseSync(":memory:");
    initSchema(empty);
    try {
      expect(renderNotesBlock(empty, PROJECT)).toBeUndefined();
    } finally {
      empty.close?.();
    }
  });

  test("caps apply per group and 0 disables the pinned list", () => {
    setInjectionSetting(db, "inject.global", 2);
    setInjectionSetting(db, "inject.project", 1);
    const block = renderNotesBlock(db, PROJECT)!;
    // Global group keeps the two newest (#10, #3); #2 falls out of its cap.
    // Project group keeps only the newest (#4); #1 falls out of its cap.
    expect(block).toContain("#10 [decision] Pinned global note");
    expect(block).toContain("#3 [config]");
    expect(block).toContain("#4 [decision]");
    expect(block).not.toContain("#1 [config] Project note alpha");
    expect(block).not.toContain("#2 [config] Bare machine note beta");

    setInjectionSetting(db, "inject.global", 0);
    setInjectionSetting(db, "inject.project", 0);
    expect(renderNotesBlock(db, PROJECT)!).not.toContain("## Pinned notes");
  });

  test("a per-project override replaces the project cap", () => {
    setInjectionSetting(db, "inject.project", 0);
    expect(setInjectionSetting(db, `inject.project:${PROJECT}`, 2).ok).toBe(true);
    const block = renderNotesBlock(db, PROJECT)!;
    expect(block).toContain("#4 [decision]");
    expect(block).toContain("#1 [config] Project note alpha");
  });

  test("the index setting caps the index and 0 disables it", () => {
    setInjectionSetting(db, "inject.index", 1);
    const block = renderNotesBlock(db, PROJECT)!;
    expect(block).toContain("#9 [general] Non-pinned matching-scope note");
    expect(block).not.toContain("#6 [general] Global note");

    setInjectionSetting(db, "inject.index", 0);
    const off = renderNotesBlock(db, PROJECT)!;
    expect(off).not.toContain("## Notes index");
    expect(off).toContain("## Pinned notes");
  });

  test("the block size setting clips the whole block", () => {
    setInjectionSetting(db, "inject.max", 600);
    const block = renderNotesBlock(db, PROJECT)!;
    expect(block.length).toBeLessThanOrEqual(600);
    expect(block).toContain("truncated");
  });
});

describe("notesForInjection", () => {
  test("newest first and retracted notes never included", () => {
    const rows = notesForInjection(db);
    expect(rows[0]?.title).toBe("Pinned global note");
    expect(rows.some((note) => note.title === "Retracted note")).toBe(false);
    expect(rows.some((note) => note.title === "Project note alpha")).toBe(true);
  });
});

describe("pinnedForSession", () => {
  test("returns the snapshot: global group first, then project group, each newest first", () => {
    const snapshot = pinnedForSession(db, PROJECT);
    expect(snapshot.pinned.map((note) => note.id)).toEqual([10, 3, 2, 4, 1]);
    expect(snapshot.limitsKey).toBe("g:12:p:12:i:6:m:6000");
  });

  test("excludes retracted and out-of-scope pinned notes", () => {
    const ids = pinnedForSession(db, PROJECT).pinned.map((note) => note.id);
    expect(ids).not.toContain(7); // retracted
    expect(ids).not.toContain(5); // another project
  });

  test("respects the caps and 0 disables the pinned set", () => {
    setInjectionSetting(db, "inject.global", 2);
    setInjectionSetting(db, "inject.project", 0);
    expect(pinnedForSession(db, PROJECT).pinned.map((note) => note.id)).toEqual([10, 3]);
    setInjectionSetting(db, "inject.global", 0);
    expect(pinnedForSession(db, PROJECT).pinned).toEqual([]);
  });

  test("the limits key reflects the resolved config (project override wins)", () => {
    setInjectionSetting(db, "inject.project", 4);
    setInjectionSetting(db, `inject.project:${PROJECT}`, 2);
    expect(pinnedForSession(db, PROJECT).limitsKey).toContain("p:2");
  });
});

describe("renderPinnedChange", () => {
  const note = (id: number, title: string): PinnedInfo => ({
    id,
    title,
    timestamp: "2026-10-27 09:00:00",
  });

  test("reports pins entering and leaving the context", () => {
    const text = renderPinnedChange([note(12, "New")], [note(3, "Old")])!;
    expect(text).toContain('#12 "New" foi fixada');
    expect(text).toContain('#3 "Old" saiu');
  });

  test("undefined when nothing entered or left", () => {
    expect(renderPinnedChange([], [])).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* Hook                                                                */
/* ------------------------------------------------------------------ */

type SystemPart = { type: "text"; text: string };

function harness(directory: string) {
  let info = { location: { directory } };
  const ctx = { session: { get: async () => info } } as unknown as PluginContext;
  const runtime = createRuntime(async (dir) => (dir === undefined ? undefined : `<notes-context>${dir}</notes-context>`));
  const call = async (sessionID = "ses_a") => {
    const event = { sessionID, system: [] as SystemPart[] };
    await runtimeHook(ctx, runtime, event);
    return event.system;
  };
  const compact = async (sessionID = "ses_a") => {
    const event = { sessionID, system: [] as SystemPart[] };
    await compactionHook(ctx, runtime, event);
    return event.system;
  };
  return {
    call,
    compact,
    runtime,
    moveTo: (next: string) => {
      info = { location: { directory: next } };
    },
  };
}

const pinned = (id: number, title: string): PinnedInfo => ({
  id,
  title,
  timestamp: "2026-10-27 09:00:00",
});

/** Harness for the pin-change notice: mutable snapshot, block and notice log. */
function pinnedHarness(initial: PinnedInfo[]) {
  let snapshot: PinnedSnapshot = { pinned: initial, limitsKey: "g:12:p:12:i:6:m:6000" };
  let block: string | undefined = "block-v1";
  const notices: Parameters<NonNullable<Runtime["notify"]>>[0][] = [];
  const ctx = {
    session: { get: async () => ({ location: { directory: "/work/a" } }) },
  } as unknown as PluginContext;
  const runtime = createRuntime(async () => block, {
    pinned: async () => snapshot,
    notify: async (notice) => {
      notices.push(notice);
    },
  });
  const call = async () => {
    const event = { sessionID: "ses_a", system: [] as SystemPart[] };
    await runtimeHook(ctx, runtime, event);
    return event;
  };
  const compact = async () => {
    const event = { sessionID: "ses_a", system: [] as SystemPart[] };
    await compactionHook(ctx, runtime, event);
    return event;
  };
  return {
    call,
    compact,
    notices,
    setPinned: (next: PinnedInfo[]) => {
      snapshot = { ...snapshot, pinned: next };
    },
    setLimitsKey: (key: string) => {
      snapshot = { ...snapshot, limitsKey: key };
    },
    setBlock: (next: string | undefined) => {
      block = next;
    },
  };
}

// Imported as `runtimeHook` for a compact harness signature (see the import above).
describe("onContext", () => {
  test("pushes one block plus the rule, byte-identical on every request", async () => {
    const { call } = harness("/work/a");
    const first = await call();
    expect(first.length).toBe(2);
    expect(first[0]!.text).toContain("<notes-context>/work/a</notes-context>");
    const second = await call();
    expect(second).toEqual(first);
  });

  test("keeps the notes rule as its own trailing system part", async () => {
    const { call } = harness("/work/a");
    const parts = await call();
    expect(parts.at(-1)?.text).toContain("Notes routing");
    expect(parts.at(-1)?.text).toContain("notes.search");
    expect(parts.at(-1)?.text).not.toContain("memory.search");
  });

  test("caches one render per session and re-renders when the directory changes", async () => {
    const { call, runtime, moveTo } = harness("/work/a");
    await call("ses_a");
    await call("ses_b");
    expect(runtime.sessions.size).toBe(2);
    const before = await call("ses_a");
    moveTo("/work/b");
    const after = await call("ses_a");
    expect(after[0]!.text).toContain("/work/b");
    expect(after[0]!.text).not.toBe(before[0]!.text);
  });

  test("pushes only the rule when the loader has no block (no store)", async () => {
    const runtime = createRuntime(async () => undefined);
    const ctx = { session: { get: async () => ({ location: { directory: "/work/a" } }) } } as unknown as PluginContext;
    const event = { sessionID: "ses_x", system: [] as SystemPart[] };
    await runtimeHook(ctx, runtime, event);
    expect(event.system.length).toBe(1);
    expect(event.system[0]!.text).toContain("Notes routing");
  });

  test("never throws when the session lookup fails", async () => {
    const runtime = createRuntime(async () => undefined);
    const ctx = {
      session: {
        get: async () => {
          throw new Error("no session");
        },
      },
    } as unknown as PluginContext;
    const event = { sessionID: "ses_y", system: [] as SystemPart[] };
    await runtimeHook(ctx, runtime, event);
    expect(event.system.length).toBe(1);
  });

  test("notifies the agent when the pinned set gains a note, once, keeping the block frozen", async () => {
    const h = pinnedHarness([pinned(1, "Alpha")]);
    await h.call();
    expect(h.notices).toHaveLength(0); // first render: nothing "changed"

    h.setPinned([pinned(2, "Beta"), pinned(1, "Alpha")]);
    h.setBlock("block-v2");
    const event = await h.call();
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]!.sessionID).toBe("ses_a");
    expect(h.notices[0]!.text).toContain("#2");
    expect(h.notices[0]!.text).toContain("Beta");
    expect(h.notices[0]!.added.map((note) => note.id)).toEqual([2]);
    expect(event.system[0]!.text).toBe("block-v1"); // frozen: no mid-session re-render

    await h.call(); // unchanged: no repeat
    expect(h.notices).toHaveLength(1);

    await h.compact(); // boundary: frozen push, then stale
    const after = await h.call();
    expect(after.system[0]!.text).toBe("block-v2"); // refreshed after the compaction
  });

  test("notifies when a note leaves the injected pinned set", async () => {
    const h = pinnedHarness([pinned(2, "Beta"), pinned(1, "Alpha")]);
    await h.call();
    h.setPinned([pinned(1, "Alpha")]);
    await h.call();
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]!.text).toContain("saiu");
    expect(h.notices[0]!.removed.map((note) => note.id)).toEqual([2]);
  });

  test("stays silent on a pinned note's contents change and refreshes after compaction", async () => {
    const h = pinnedHarness([pinned(1, "Alpha")]);
    await h.call();
    h.setPinned([{ ...pinned(1, "Alpha"), timestamp: "2026-10-27 10:00:00" }]);
    h.setBlock("block-updated");
    const event = await h.call();
    expect(h.notices).toHaveLength(0);
    expect(event.system[0]!.text).toBe("block-v1"); // frozen: no mid-session re-render

    await h.compact();
    const after = await h.call();
    expect(after.system[0]!.text).toBe("block-updated");
  });

  test("stays silent on a config change (limits key) and refreshes after compaction", async () => {
    const h = pinnedHarness([pinned(1, "Alpha")]);
    await h.call();
    h.setLimitsKey("g:6:p:6:i:6:m:6000"); // a limit changed in the notes screen
    h.setBlock("block-config");
    const event = await h.call();
    expect(h.notices).toHaveLength(0); // same notes: nothing entered or left
    expect(event.system[0]!.text).toBe("block-v1"); // frozen: no mid-session re-render

    await h.compact();
    const after = await h.call();
    expect(after.system[0]!.text).toBe("block-config");
  });

  test("keeps the block byte-identical across requests while a note is pinned mid-turn", async () => {
    // Regression: the pin must not shift the system head (prefix-cache).
    const h = pinnedHarness([pinned(1, "Alpha")]);
    const first = await h.call();
    h.setPinned([pinned(2, "Beta"), pinned(1, "Alpha")]);
    h.setBlock("block-v2");
    const second = await h.call();
    expect(second).toEqual(first);
  });

  test("does not notify when the pinned loader is absent", async () => {
    const runtime = createRuntime(async () => "block");
    const ctx = { session: { get: async () => ({ location: { directory: "/work/a" } }) } } as unknown as PluginContext;
    const call = async () => {
      const event = { sessionID: "ses_a", system: [] as SystemPart[] };
      await runtimeHook(ctx, runtime, event);
      return event;
    };
    await call();
    const event = await call();
    expect(event.system[0]!.text).toBe("block");
  });
});

/* ------------------------------------------------------------------ */
/* Compaction prefix contract                                          */
/* ------------------------------------------------------------------ */

// The provider caches the request prefix. The compaction request is built with
// the same system as the agent loop, so this layer must append the SAME bytes,
// in the SAME order, on both hooks — otherwise the head diverges and the whole
// conversation is re-prefilled.
describe("onCompaction (prefix contract)", () => {
  test("emits exactly the same system as onContext for the same session/state", async () => {
    const { call, compact } = harness("/work/a");
    const contextSystem = await call("ses_c");
    expect(await compact("ses_c")).toEqual(contextSystem);
  });

  test("uses the cached render, never re-renders, so the bytes match the warm request", async () => {
    let current = "block-v1";
    const runtime = createRuntime(async () => current);
    const ctx = {
      session: { get: async () => ({ location: { directory: "/work/c" } }) },
    } as unknown as PluginContext;
    const warm = { sessionID: "ses_d", system: [] as SystemPart[] };
    await runtimeHook(ctx, runtime, warm);
    current = "block-v2"; // a note changed after the warm request
    const compacted = { sessionID: "ses_d", system: [] as SystemPart[] };
    await compactionHook(ctx, runtime, compacted);
    expect(compacted.system).toEqual(warm.system);
  });

  test("builds the block when there is no cached render", async () => {
    const { compact } = harness("/work/b");
    const system = await compact("ses_fresh");
    expect(system.length).toBe(2);
    expect(system[0]!.text).toContain("/work/b");
    expect(system.at(-1)!.text).toBe(NOTES_ROUTING_RULE);
  });

  test("marks the cached block stale so the first context after compaction refreshes it", async () => {
    let current = "block-v1";
    const runtime = createRuntime(async () => current);
    const ctx = {
      session: { get: async () => ({ location: { directory: "/work/c" } }) },
    } as unknown as PluginContext;
    const call = async () => {
      const event = { sessionID: "ses_s", system: [] as SystemPart[] };
      await runtimeHook(ctx, runtime, event);
      return event.system;
    };
    const compact = async () => {
      const event = { sessionID: "ses_s", system: [] as SystemPart[] };
      await compactionHook(ctx, runtime, event);
      return event.system;
    };
    const warm = await call();
    current = "block-v2"; // changed mid-session after the warm request
    expect(await compact()).toEqual(warm); // frozen push keeps the compaction prefix
    const refreshed = await call();
    expect(refreshed.length).toBe(2);
    expect(refreshed[0]!.text).toBe("block-v2");
  });

  test("never throws and still pushes the rule when the session lookup fails", async () => {
    const runtime = createRuntime(async () => undefined);
    const ctx = {
      session: {
        get: async () => {
          throw new Error("no session");
        },
      },
    } as unknown as PluginContext;
    const event = { sessionID: "ses_err", system: [] as SystemPart[] };
    await compactionHook(ctx, runtime, event);
    expect(event.system.length).toBe(1);
    expect(event.system[0]!.text).toBe(NOTES_ROUTING_RULE);
  });
});

/* ------------------------------------------------------------------ */
/* Layer ownership                                                     */
/* ------------------------------------------------------------------ */

describe("layer isolation", () => {
  test("the notes rule never mentions the memory layer", () => {
    expect(NOTES_ROUTING_RULE.toLowerCase()).not.toContain("memory.search");
    expect(NOTES_ROUTING_RULE.toLowerCase()).not.toContain("<memory-context>");
  });

  test("the notes rule names the pin tools and leaves 'remember' to the memory layer", () => {
    expect(NOTES_ROUTING_RULE).toContain("notes.pin <id>");
    expect(NOTES_ROUTING_RULE).toContain("notes.unpin");
    expect(NOTES_ROUTING_RULE.toLowerCase()).not.toContain("remember");
    expect(NOTES_ROUTING_RULE.toLowerCase()).not.toContain("lembra");
    expect(NOTES_ROUTING_RULE.toLowerCase()).not.toContain("guarda");
  });

  test("the store honors $NOTES_DB (the memory plugin used to ignore it)", () => {
    const previous = process.env.NOTES_DB;
    try {
      process.env.NOTES_DB = "/tmp/isolated-notes.db";
      expect(notesDbPath()).toBe("/tmp/isolated-notes.db");
    } finally {
      if (previous === undefined) delete process.env.NOTES_DB;
      else process.env.NOTES_DB = previous;
    }
  });
});
