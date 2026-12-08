/**
 * Notes GUI — shared data layer for both transports.
 *
 * The desktop main process serves these handlers over IPC (`main.ts`), and the
 * server plugin serves the same ones over RPC (`../rpc.ts`) so any window can
 * read/write the notes.db of whichever server it is routed to (the desktop main
 * only holds the host DB). All database work stays in `../store.ts`, shared
 * with the `notes.*` tools; this module only maps rows to the contract shapes.
 */

import { execFileSync } from "node:child_process"
import type {
  AddInput,
  DeleteInput,
  DisputeInput,
  ListOptions,
  Note,
  NoteDetail,
  NoteResult,
  RestoreInput,
  RetractInput,
  SearchInput,
  Status,
  UpdateInput,
} from "./contract"
import {
  addNote,
  countNotes,
  confirmNote,
  deleteNote,
  disputeNote,
  getStore,
  listNotes,
  noteHistory,
  notesDbPath,
  pinNote,
  restoreNote,
  retractNote,
  searchNotes,
  unpinNote,
  updateNote,
  viewNote,
  type Db,
  type NoteRow,
  type RevisionRow,
} from "../store.js"

/* ------------------------------------------------------------------ */
/* Row mapping (DB snake_case -> contract camelCase)                    */
/* ------------------------------------------------------------------ */

const toNote = (r: NoteRow): Note => ({
  id: r.id,
  timestamp: r.timestamp,
  category: r.category,
  title: r.title,
  content: r.content,
  tags: r.tags ?? undefined,
  scope: r.scope ?? undefined,
  projects: r.projects,
  author: r.author ?? undefined,
  verifiedAt: r.verified_at ?? undefined,
  disputedAt: r.disputed_at ?? undefined,
  retractedAt: r.retracted_at ?? undefined,
  statusReason: r.status_reason ?? undefined,
  pinned: r.pinned === 1 || r.pinned === true,
})

const toRevision = (r: RevisionRow): NoteDetail["revisions"][number] => ({
  id: r.id,
  revisedAt: r.revised_at,
  timestamp: r.timestamp,
  category: r.category,
  tags: r.tags ?? undefined,
  scope: r.scope ?? undefined,
  projects: r.projects,
  title: r.title,
  content: r.content,
})

/*
 * The OS user that auto-fills the form's "Autor" field. Resolved where the
 * handlers run (main process or server process), where env vars and `whoami`
 * are available.
 */
function osUser(): string {
  const envUser = process.env.USER || process.env.LOGNAME || process.env.USERNAME
  if (envUser && envUser.trim()) return envUser.trim()
  try {
    return execFileSync("whoami", { encoding: "utf8", timeout: 2000 }).trim()
  } catch {
    return ""
  }
}

const failure = (error: string): NoteResult => ({ ok: false, error })

const fromWrite = (r: { ok: true; note: NoteRow } | { ok: false; error: string }): NoteResult =>
  r.ok ? { ok: true, note: toNote(r.note) } : failure(r.error)

/** The handler surface both transports serve (the `NotesApi`/`NotesRpc` body). */
export type NotesApiImpl = {
  whoami: () => Promise<string>
  status: () => Promise<Status>
  count: () => Promise<number>
  list: (opts: ListOptions) => Promise<Note[]>
  view: (id: number) => Promise<Note | undefined>
  detail: (id: number) => Promise<NoteDetail | undefined>
  search: (input: SearchInput) => Promise<Note[]>
  add: (input: AddInput) => Promise<NoteResult>
  update: (input: UpdateInput) => Promise<NoteResult>
  confirm: (id: number) => Promise<NoteResult>
  dispute: (input: DisputeInput) => Promise<NoteResult>
  retract: (input: RetractInput) => Promise<NoteResult>
  pin: (id: number) => Promise<NoteResult>
  unpin: (id: number) => Promise<NoteResult>
  restore: (input: RestoreInput) => Promise<NoteResult>
  delete: (input: DeleteInput) => Promise<NoteResult>
}

/**
 * The handler surface both transports serve (the `NotesApi`/`NotesRpc` body).
 * `getStore` is injectable so tests run against an isolated database instead
 * of the process-wide `$NOTES_DB` cache.
 */
export type NotesApiDeps = {
  getStore?: () => Promise<{ store: { db: Db; fts: boolean } | null; reason: string }>
}

export function createNotesApi(deps: NotesApiDeps = {}): NotesApiImpl {
  const resolve = deps.getStore ?? getStore
  const requireDb = async (): Promise<Db> => {
    const { store, reason } = await resolve()
    if (!store) throw new Error(reason)
    return store.db
  }
  return {
    whoami: async (): Promise<string> => osUser(),

    status: async (): Promise<Status> => {
      const { store } = await resolve()
      return {
        driver: store ? "sqlite" : "none",
        hasFts: store?.fts ?? false,
        dbPath: notesDbPath(),
      }
    },

    count: async (): Promise<number> => countNotes(await requireDb()),

    list: async (opts: ListOptions): Promise<Note[]> => listNotes(await requireDb(), opts).map(toNote),

    view: async (id: number): Promise<Note | undefined> => {
      const row = viewNote(await requireDb(), id)
      return row ? toNote(row) : undefined
    },

    detail: async (id: number): Promise<NoteDetail | undefined> => {
      const history = noteHistory(await requireDb(), id)
      if (!history) return undefined
      return { note: toNote(history.note), revisions: history.revisions.map(toRevision) }
    },

    search: async (input: SearchInput): Promise<Note[]> =>
      searchNotes(await requireDb(), input.query, input).map(toNote),

    add: async (input: AddInput): Promise<NoteResult> => fromWrite(addNote(await requireDb(), input)),

    update: async (input: UpdateInput): Promise<NoteResult> =>
      fromWrite(updateNote(await requireDb(), input)),

    confirm: async (id: number): Promise<NoteResult> => fromWrite(confirmNote(await requireDb(), id)),

    dispute: async (input: DisputeInput): Promise<NoteResult> =>
      fromWrite(disputeNote(await requireDb(), input.id, input.reason)),

    retract: async (input: RetractInput): Promise<NoteResult> =>
      fromWrite(retractNote(await requireDb(), input.id, input.reason)),

    pin: async (id: number): Promise<NoteResult> => fromWrite(pinNote(await requireDb(), id)),

    unpin: async (id: number): Promise<NoteResult> => fromWrite(unpinNote(await requireDb(), id)),

    restore: async (input: RestoreInput): Promise<NoteResult> =>
      fromWrite(restoreNote(await requireDb(), input.id, input.revisionId)),

    delete: async (input: DeleteInput): Promise<NoteResult> => fromWrite(deleteNote(await requireDb(), input.id)),
  }
}