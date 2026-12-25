/**
 * Notes GUI ambient types (no import/export) so every `src/gui/*.ts` file sees
 * them. Listed in `src/gui/tsconfig.json`'s `files`, alongside the Psychoscript
 * contract declarations (`@opencode/plugin/gui-experimental/opencode.d.ts`).
 *
 * The note/input types mirror the server's `opencode.notes` RPC contract
 * (`src/server/contract.ts`) across the RPC: the GUI never opens notes.db or
 * the OpenCode database, it talks to the RPC. They are mirrored (not imported)
 * so the GUI bundle stays self-contained — the server contract pulls `effect`
 * and `@opencode/schema`, which the Psychoscript VM does not have.
 */

interface Note {
  id: number;
  timestamp: string;
  category: string;
  tags?: string | undefined;
  scope?: string | undefined;
  /**
   * Absolute project paths. Non-empty only when `scope` is `"project"`;
   * one or more paths for project-scoped notes (multi-project support), empty
   * array for `"all"`/`"machine"` scopes.
   */
  projects: readonly string[];
  title: string;
  content: string;
  author?: string | undefined;
  verifiedAt?: string | undefined;
  disputedAt?: string | undefined;
  retractedAt?: string | undefined;
  statusReason?: string | undefined;
  pinned: boolean;
}

interface Revision {
  id: number;
  revisedAt: string;
  timestamp: string;
  category: string;
  tags?: string | undefined;
  scope?: string | undefined;
  /** Absolute project paths (from the `note_revision_projects` join table). */
  projects: readonly string[];
  title: string;
  content: string;
}

interface NoteDetail {
  note: Note;
  revisions: Revision[];
}

interface NoteResult {
  ok: boolean;
  error?: string | undefined;
  note?: Note | undefined;
}

type Driver = "sqlite" | "none";

/** Server-process identity: which server process answered the status call. */
interface ServerBlock {
  pid: number;
  hostname?: string | undefined;
  appVersion: string;
  dbPath: string;
}

interface Status {
  driver: Driver;
  hasFts: boolean;
  dbPath: string;
  /** Which server process answered; absent on older servers. */
  server?: ServerBlock | undefined;
}

interface ListOptions {
  limit?: number | undefined;
  all?: boolean | undefined;
}

interface SearchInput {
  query: string;
  limit?: number | undefined;
  all?: boolean | undefined;
}

interface AddInput {
  category: string;
  title: string;
  content: string;
  tags?: string | undefined;
  author?: string | undefined;
  /** Scope type: `"all"`, `"machine"` or `"project"`. */
  scope?: string | undefined;
  /** Absolute project paths, used when `scope` is `"project"`. */
  projects?: readonly string[] | undefined;
}

interface UpdateInput {
  id: number;
  title?: string | undefined;
  content?: string | undefined;
  tags?: string | undefined;
  category?: string | undefined;
  /** Scope type: `"all"`, `"machine"` or `"project"`. */
  scope?: string | undefined;
  /** Omit to keep the current set, `[]` to clear. */
  projects?: readonly string[] | undefined;
}

interface DisputeInput {
  id: number;
  reason: string;
}

interface RetractInput {
  id: number;
  reason?: string | undefined;
}

interface RestoreInput {
  id: number;
  revisionId: number;
}

interface DeleteInput {
  id: number;
}

/** One per-project override: an absolute project path and its pinned-note cap. */
interface ProjectOverride {
  project: string;
  limit: number;
}

/** The injection config: caps for the injected block plus per-project overrides. */
interface Limits {
  global: number;
  project: number;
  overrides: readonly ProjectOverride[];
  index: number;
  max: number;
}

/** The whole config in one write: overrides are replaced wholesale. */
type SetLimitsInput = Limits;

/** The RPC client the surfaces talk to (rpc.ts). */
interface NotesRpcClient {
  call(method: string, input?: unknown): Promise<unknown>;
  status(): Promise<Status>;
  count(): Promise<number>;
  whoami(): Promise<string>;
  list(opts: ListOptions): Promise<Note[]>;
  view(id: number): Promise<Note | undefined>;
  detail(id: number): Promise<NoteDetail | undefined>;
  search(input: SearchInput): Promise<Note[]>;
  add(input: AddInput): Promise<NoteResult>;
  update(input: UpdateInput): Promise<NoteResult>;
  confirm(id: number): Promise<NoteResult>;
  dispute(input: DisputeInput): Promise<NoteResult>;
  retract(input: RetractInput): Promise<NoteResult>;
  pin(id: number): Promise<NoteResult>;
  unpin(id: number): Promise<NoteResult>;
  restore(input: RestoreInput): Promise<NoteResult>;
  delete(input: DeleteInput): Promise<NoteResult>;
  getLimits(): Promise<Limits>;
  setLimits(input: SetLimitsInput): Promise<Limits>;
}

/** The localized-string function the surfaces receive (`I18n.T`, named args). */
type TFunc = (key: string, args?: Record<string, unknown>) => string;

/** Which filter combo a popover/button renders. */
type ComboWhich = "scope" | "category" | "tag";

/** Which surface opened a contribution (panel or global overlay). */
type FormOrigin = "panel" | "modal";

/** How note bodies display; shared by both surfaces, carried across a hot reload. */
interface RenderMode {
  mode: "markdown" | "raw";
}

/** The body's dependency bundle (init.ts wires it). */
interface NotesBodyDeps {
  ctx: WindowContext;
  mode: "panel" | "modal";
  api: NotesRpcClient;
  getServer: () => string | undefined | null;
  renderMode: RenderMode;
  renderSig: ScriptSignal<any[]>;
  currentProjectPath: () => string;
  openAdd: () => void;
  openEdit: (note: Note) => void;
  /** Overlay-only: opens the injection-settings dialog. */
  openSettings?: () => void;
  /** Overlay-only: the server picker writes the new key. */
  onServerChange?: (serverKey: string) => void;
  comboPopoverId: string;
}

/** The body surface: render + load + combo popover + whoami/projects accessors. */
interface NotesBody {
  render(view: View): UiNode;
  load(): Promise<void>;
  renderComboPopover(view: View, props: PopoverProps): UiNode | null;
  openCombo(which: ComboWhich): void;
  getLoading(): boolean;
  whoami(): string;
  setWhoami(value: string): void;
  getProjects(): string[];
  getNoteProjectPaths(): string[];
  ensureWhoami(): Promise<string>;
  api: NotesRpcClient;
  reloadDetail(id: number | null): Promise<void>;
}

/** The form's dependency bundle (init.ts wires it). */
interface NotesFormDeps {
  ctx: WindowContext;
  panelBody: NotesBody;
  overlayBody: NotesBody;
  /** Seeds the project scope when the form switches to `"project"`. */
  currentProjectPath: () => string;
  /** Re-register the form dialog with the current title (init). */
  onFormOpen: () => void;
}

/** The add/edit form surface (one dialog shared by both surfaces). */
interface NotesForm {
  render(view: View): UiNode;
  renderProjectPopover(view: View): UiNode;
  openAdd(who: FormOrigin): Promise<void>;
  openEdit(note: Note, who: FormOrigin): void;
  closeForm(): void;
  onDismiss(): void;
  dialogTitle(): string;
}

/** The settings dialog's dependency bundle. */
interface NotesSettingsDeps {
  ctx: WindowContext;
  /** The overlay's bound server key. */
  getServer: () => string | undefined | null;
  /** Re-open the overlay after a save, cancel or dismiss. */
  onClosed: () => void;
}

/** The injection-settings dialog surface. */
interface NotesSettings {
  render(view: View): UiNode | null;
  load(): Promise<void>;
  onDismiss(): void;
}