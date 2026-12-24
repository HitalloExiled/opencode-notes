/**
 * Notes RPC contract.
 *
 * Types (used by the window and the server for shaping data) are declared
 * next to the runtime Effect schemas (used by the RPC bridge to
 * encode/decode). The two are kept in lockstep: every `type` has a matching
 * schema and vice versa.
 *
 * Only server-safe modules are importable here: `effect` (`Schema`) and
 * `@opencode/schema/rpc` (`Rpc`). The server entry imports this file (via
 * `src/rpc.ts`), so a GUI-only module (`@opencode/plugin/gui`) would fail
 * the plugin load — the host rejects it outside the window.
 */

import { Rpc } from "@opencode/schema/rpc"
import { Schema } from "effect"

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type Note = {
  id: number
  timestamp: string
  category: string
  tags?: string | undefined
  scope?: string | undefined
  /**
   * Absolute project paths. Non-empty only when `scope` is `"project"`;
   * one or more paths for project-scoped notes (multi-project support), empty
   * array for `"all"`/`"machine"` scopes.
   */
  projects: readonly string[]
  title: string
  content: string
  author?: string | undefined
  verifiedAt?: string | undefined
  disputedAt?: string | undefined
  retractedAt?: string | undefined
  statusReason?: string | undefined
  pinned: boolean
}

export type Revision = {
  id: number
  revisedAt: string
  timestamp: string
  category: string
  tags?: string | undefined
  scope?: string | undefined
  /**
   * Absolute project paths (from the `note_revision_projects` join table).
   * Non-empty only when `scope` is `"project"`.
   */
  projects: readonly string[]
  title: string
  content: string
}

export type NoteDetail = {
  note: Note
  revisions: Revision[]
}

export type NoteResult = {
  ok: boolean
  error?: string | undefined
  note?: Note | undefined
}

export type Driver = "sqlite" | "none"

/** Server-process identity: which server process answered the status call. */
export type ServerBlock = {
  pid: number
  hostname?: string | undefined
  appVersion: string
  dbPath: string
}

export type Status = {
  driver: Driver
  hasFts: boolean
  dbPath: string
  /** Which server process answered; absent on older servers. */
  server?: ServerBlock | undefined
}

export type ListOptions = {
  limit?: number | undefined
  all?: boolean | undefined
}

export type SearchInput = {
  query: string
  limit?: number | undefined
  all?: boolean | undefined
}

export type AddInput = {
  category: string
  title: string
  content: string
  tags?: string | undefined
  author?: string | undefined
  /**
   * Scope type: `"all"`, `"machine"` or `"project"`.
   */
  scope?: string | undefined
  /**
   * Absolute project paths, used when `scope` is `"project"`. One or more
   * paths (multi-project); empty/omitted for other scopes.
   */
  projects?: readonly string[]
}

export type UpdateInput = {
  id: number
  title?: string | undefined
  content?: string | undefined
  tags?: string | undefined
  category?: string | undefined
  /**
   * Scope type: `"all"`, `"machine"` or `"project"`.
   */
  scope?: string | undefined
  /**
   * Absolute project paths, used when `scope` is `"project"`. One or more
   * paths (multi-project); omit to keep the current set, `[]` to clear.
   */
  projects?: readonly string[]
}

export type DisputeInput = {
  id: number
  reason: string
}

export type RetractInput = {
  id: number
  reason?: string | undefined
}

export type RestoreInput = {
  id: number
  revisionId: number
}

export type DeleteInput = {
  id: number
}

/** One per-project override: an absolute project path and its pinned-note cap. */
export type ProjectOverride = {
  project: string
  limit: number
}

/**
 * The injection config (replaces the old `NOTES_INJECT`/`NOTES_INDEX`/
 * `NOTES_INJECT_MAX` env vars): the pinned-note cap for global scopes, the
 * default cap for project scopes plus per-project overrides, how many index
 * titles are listed, and the character cap for the whole block.
 */
export type Limits = {
  global: number
  project: number
  overrides: readonly ProjectOverride[]
  index: number
  max: number
}

/** The whole config in one write: overrides are replaced wholesale. */
export type SetLimitsInput = Limits

/* ------------------------------------------------------------------ */
/* Schemas (runtime — mirror the types above)                          */
/* ------------------------------------------------------------------ */

const optString = Schema.optional(Schema.String)
const optNum = Schema.optional(Schema.Number)
const optBool = Schema.optional(Schema.Boolean)

export const noteSchema = Schema.Struct({
  id: Schema.Number,
  timestamp: Schema.String,
  category: Schema.String,
  tags: optString,
  scope: optString,
  projects: Schema.Array(Schema.String),
  title: Schema.String,
  content: Schema.String,
  author: optString,
  verifiedAt: optString,
  disputedAt: optString,
  retractedAt: optString,
  statusReason: optString,
  pinned: Schema.Boolean,
})

export const revisionSchema = Schema.Struct({
  id: Schema.Number,
  revisedAt: Schema.String,
  timestamp: Schema.String,
  category: Schema.String,
  tags: optString,
  scope: optString,
  projects: Schema.Array(Schema.String),
  title: Schema.String,
  content: Schema.String,
})

export const noteDetailSchema = Schema.Struct({
  note: noteSchema,
  revisions: Schema.Array(revisionSchema),
})

export const noteResultSchema = Schema.Struct({
  ok: Schema.Boolean,
  error: optString,
  note: Schema.optional(noteSchema),
})

export const driverSchema = Schema.Union([
  Schema.Literal("sqlite"),
  Schema.Literal("none"),
])

export const serverSchema = Schema.Struct({
  pid: Schema.Number,
  hostname: Schema.optional(Schema.String),
  appVersion: Schema.String,
  dbPath: Schema.String,
})

export const statusSchema = Schema.Struct({
  driver: driverSchema,
  hasFts: Schema.Boolean,
  dbPath: Schema.String,
  server: Schema.optional(serverSchema),
})

export const listOptionsSchema = Schema.Struct({
  limit: optNum,
  all: optBool,
})

export const searchInputSchema = Schema.Struct({
  query: Schema.String,
  limit: optNum,
  all: optBool,
})

export const addInputSchema = Schema.Struct({
  category: Schema.String,
  title: Schema.String,
  content: Schema.String,
  tags: optString,
  author: optString,
  scope: optString,
  projects: Schema.optional(Schema.Array(Schema.String)),
})

export const updateInputSchema = Schema.Struct({
  id: Schema.Number,
  title: optString,
  content: optString,
  tags: optString,
  category: optString,
  scope: optString,
  projects: Schema.optional(Schema.Array(Schema.String)),
})

export const disputeInputSchema = Schema.Struct({
  id: Schema.Number,
  reason: Schema.String,
})

export const retractInputSchema = Schema.Struct({
  id: Schema.Number,
  reason: optString,
})

export const restoreInputSchema = Schema.Struct({
  id: Schema.Number,
  revisionId: Schema.Number,
})

export const deleteInputSchema = Schema.Struct({
  id: Schema.Number,
})

export const projectOverrideSchema = Schema.Struct({
  project: Schema.String,
  limit: Schema.Number,
})

export const limitsSchema = Schema.Struct({
  global: Schema.Number,
  project: Schema.Number,
  overrides: Schema.Array(projectOverrideSchema),
  index: Schema.Number,
  max: Schema.Number,
})

export const setLimitsInputSchema = limitsSchema

/* ------------------------------------------------------------------ */
/* The RPC                                                             */
/* ------------------------------------------------------------------ */

/**
 * The GUI data surface over RPC: any window reads/writes the notes.db of
 * whichever server it is routed to. The effect schemas are adapted with
 * `toStandardSchemaV1`.
 */
export const NotesRpc = Rpc.define({
  id: "opencode.notes",
  methods: {
    status: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(statusSchema),
    },
    count: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Number),
    },
    whoami: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.String),
    },
    list: {
      input: Schema.toStandardSchemaV1(listOptionsSchema),
      output: Schema.toStandardSchemaV1(Schema.Array(noteSchema)),
    },
    view: {
      input: Schema.toStandardSchemaV1(Schema.Number),
      output: Schema.toStandardSchemaV1(Schema.optional(noteSchema)),
    },
    detail: {
      input: Schema.toStandardSchemaV1(Schema.Number),
      output: Schema.toStandardSchemaV1(Schema.optional(noteDetailSchema)),
    },
    search: {
      input: Schema.toStandardSchemaV1(searchInputSchema),
      output: Schema.toStandardSchemaV1(Schema.Array(noteSchema)),
    },
    add: {
      input: Schema.toStandardSchemaV1(addInputSchema),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    update: {
      input: Schema.toStandardSchemaV1(updateInputSchema),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    confirm: {
      input: Schema.toStandardSchemaV1(Schema.Number),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    dispute: {
      input: Schema.toStandardSchemaV1(disputeInputSchema),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    retract: {
      input: Schema.toStandardSchemaV1(retractInputSchema),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    pin: {
      input: Schema.toStandardSchemaV1(Schema.Number),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    unpin: {
      input: Schema.toStandardSchemaV1(Schema.Number),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    restore: {
      input: Schema.toStandardSchemaV1(restoreInputSchema),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    delete: {
      input: Schema.toStandardSchemaV1(deleteInputSchema),
      output: Schema.toStandardSchemaV1(noteResultSchema),
    },
    getLimits: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(limitsSchema),
    },
    setLimits: {
      input: Schema.toStandardSchemaV1(setLimitsInputSchema),
      output: Schema.toStandardSchemaV1(limitsSchema),
    },
  },
  events: {},
})
