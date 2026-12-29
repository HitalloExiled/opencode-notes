/**
 * Notes window half (Psychoscript): the side panel, the global overlay dialog,
 * the add/edit form and the injection-settings dialog, plus the command and the
 * shell slots. One implementation per surface (body.ts) keeps the panel and
 * the overlay in parity; this file wires them to the host, the load triggers
 * and the locale.
 *
 * Static-title contributions (command, panel, dialogs) are re-registered on
 * locale change (withdraw + re-add, the official pattern). Popovers and slots
 * have dynamic render functions and are registered once.
 *
 * ESM sources bundled by esbuild into the single gui/dist/init.js the
 * Psychoscript VM loads. The entry keeps the contract shape — `module.exports =
 * defineWindow(...)` (the host reads module.exports directly, no default
 * unwrap). Host modules are named imports (external -> bare require, no interop
 * wrapper). The view/input types are ambient (types.d.ts).
 */
import { defineWindow } from "@opencode/plugin";
import { icon, row, text } from "@opencode/ui";

import { createRpc } from "./rpc";
import { createNotesBody } from "./body";
import { createNotesForm } from "./form";
import { createNotesSettings } from "./settings";

module.exports = defineWindow((ctx) => {
  const { Sessions, Server, Servers, Store, Dialog, Layout, I18n } = ctx.services;

  const T: TFunc = (key, args) => I18n.T(key, args);

  /* ---------- bound servers ---------- */

  // The panel binds to the routed session's server; the overlay picks its
  // own server (persisted across windows and restarts), falling back to the
  // window's current server.
  const overlayServer = Store.Value<string>("overlay-server", "");

  function getPanelServer(): string | null {
    const routed = Sessions.Routed();
    return routed ? routed.serverId : null;
  }

  function getOverlayServer(): string | null {
    const stored = overlayServer.Get();
    if (stored) return stored;
    return Servers.Current() ?? null;
  }

  function currentProjectPath(): string {
    const routed = Sessions.Routed();
    return routed ? routed.directory ?? "" : "";
  }

  /* ---------- shared render state ---------- */

  // How note bodies display; shared by both surfaces, carried across a
  // hot reload.
  const renderMode: RenderMode = { mode: "markdown" };
  const renderSig = ctx.CreateSignal();
  ctx.BindHotState(
    () => ({ renderMode: renderMode.mode }),
    (saved) => {
      if (saved && (saved.renderMode === "markdown" || saved.renderMode === "raw")) {
        renderMode.mode = saved.renderMode;
      }
    },
  );

  /* ---------- surfaces ---------- */

  const panelApi = createRpc(Server, getPanelServer);
  const overlayApi = createRpc(Server, getOverlayServer);

  // Forward refs: the bodies' closures reference the form and settings, which
  // are created below; setup finishes before any handler can run.
  let form: NotesForm;
  let settings: NotesSettings;

  const panelBody: NotesBody = createNotesBody({
    ctx,
    mode: "panel",
    api: panelApi,
    getServer: getPanelServer,
    renderMode,
    renderSig,
    currentProjectPath,
    openAdd: () => {
      void form.openAdd("panel");
    },
    openEdit: (note) => form.openEdit(note, "panel"),
    comboPopoverId: "combo-panel",
  });

  const overlayBody: NotesBody = createNotesBody({
    ctx,
    mode: "modal",
    api: overlayApi,
    getServer: getOverlayServer,
    renderMode,
    renderSig,
    currentProjectPath,
    openAdd: () => {
      void form.openAdd("modal");
    },
    openEdit: (note) => form.openEdit(note, "modal"),
    openSettings: () => {
      void settings.load();
      Dialog.Open("settings");
    },
    onServerChange: (key) => {
      overlayServer.Set(key);
      void overlayBody.load();
    },
    comboPopoverId: "combo-modal",
  });

  form = createNotesForm({
    ctx,
    panelBody,
    overlayBody,
    currentProjectPath,
    onFormOpen: refreshFormDialog,
  });

  settings = createNotesSettings({
    ctx,
    getServer: getOverlayServer,
    onClosed: () => {
      // Back to the overlay: settings was opened from its header, and
      // Dialog.Open closed the overlay when it opened.
      Dialog.Open("overlay");
    },
  });

  /* ---------- registration ---------- */

  let commandReg: Contribution | null = null;
  let panelReg: Contribution | null = null;
  let overlayReg: Contribution | null = null;
  let settingsReg: Contribution | null = null;
  let formReg: Contribution | null = null;

  function openPanel(sessionId?: string): void {
    Layout.OpenPanel("notes", sessionId ? { sessionId } : undefined);
  }

  function formDialogSpec(): DialogSpec {
    return {
      id: "form",
      title: form.dialogTitle(),
      size: "normal",
      render: (view) => form.render(view),
      onDismiss: () => form.onDismiss(),
    };
  }

  // Re-register only the form dialog (its title follows add/edit mode) while
  // it is closed — withdrawing the other contributions here would take the
  // user's panel tab down.
  function refreshFormDialog(): void {
    if (formReg != null) formReg.Withdraw();
    formReg = ctx.AddDialog(formDialogSpec());
  }

  function register(): void {
    if (commandReg != null) commandReg.Withdraw();
    if (panelReg != null) panelReg.Withdraw();
    if (overlayReg != null) overlayReg.Withdraw();
    if (settingsReg != null) settingsReg.Withdraw();
    if (formReg != null) formReg.Withdraw();
    commandReg = null;
    panelReg = null;
    overlayReg = null;
    settingsReg = null;
    formReg = null;

    commandReg = ctx.AddCommand({
      id: "open",
      title: T("command.open.title"),
      description: T("command.open.description"),
      bind: "mod+shift+n",
      group: "general",
      section: "general",
      requiresSession: true,
      run: () => {
        if (Sessions.Routed() == null) return;
        openPanel();
      },
    });

    // No session.panel menu item: the panel's own launcher (AddPanel,
    // `launcher` defaults to true) already lists it in the + menu and the
    // New tab view — a menu item alongside it shows the panel twice.
    panelReg = ctx.AddPanel({
      id: "notes",
      title: T("notesTitle"),
      description: T("panel.description"),
      icon: "file-document",
      tabTitle: () => T("notesTitle"),
      render: (view) => {
        // Safety net: the side region can come back without a signal
        // (strip restore), so load when the tab shows and is dirty.
        if (panelDirty && panelVisible()) {
          panelDirty = false;
          void panelBody.load();
        }
        return panelBody.render(view);
      },
    });

    overlayReg = ctx.AddDialog({
      id: "overlay",
      title: T("modal.title"),
      size: "fullscreen",
      render: (view) => overlayBody.render(view),
      onDismiss: () => {
        Dialog.Close();
      },
    });

    settingsReg = ctx.AddDialog({
      id: "settings",
      title: T("settings.title"),
      size: "normal",
      render: (view) => settings.render(view),
      onDismiss: () => settings.onDismiss(),
    });

    formReg = ctx.AddDialog(formDialogSpec());
  }

  register();
  I18n.Changed.Connect(() => {
    register();
  });

  /* ---------- popovers (dynamic renders: registered once) ---------- */

  ctx.AddPopover({
    id: "combo-panel",
    render: (view, props) => panelBody.renderComboPopover(view, props),
  });

  ctx.AddPopover({
    id: "combo-modal",
    render: (view, props) => overlayBody.renderComboPopover(view, props),
  });

  ctx.AddPopover({
    id: "form-project",
    render: (view) => form.renderProjectPopover(view),
  });

  /* ---------- slots (dynamic renders: registered once) ---------- */

  // The project/location menu entry: a row that opens the side panel. The
  // host mounts the slot inside the menu, only while it is open. Frozen so
  // the host decodes the style once (the shared-row contract in the d.ts).
  const MENU_ROW = Object.freeze({
    w: "full",
    gap: 8,
    align: "center",
    py: 6,
    px: 8,
    radius: 6,
    hover: "surface-hover",
    press: "surface-press",
  } as UiBoxProps);

  ctx.AddSlot({
    id: "location-menu",
    at: "session.location.menu",
    render: (view, props) =>
      row(
        MENU_ROW,
        {
          key: "notes-location-entry",
          focusable: true,
          label: T("menu.notes"),
          onPress: view.Handler(() => openPanel(props.sessionId)),
        },
        [
          icon("file-document", { size: 14, color: "text-weak" }),
          text(T("menu.notes"), { size: 13, color: "text-base" }),
        ],
      ),
  });

  // Sidebar entry: a row in the sidebar's section group (sidebar.section —
  // above the built-in items) that opens the global overlay. It replaces the
  // header pill (the title row stays clean). sidebar.header was tried first
  // but the host renders a single entry there (measured on the desktop
  // 2.6.7), so the entries live in the section group.
  ctx.AddSlot({
    id: "notes-sidebar-entry",
    at: "sidebar.section",
    order: -5,
    render: (view) =>
      row(
        MENU_ROW,
        {
          key: "notes-sidebar-entry",
          focusable: true,
          label: T("menu.notes"),
          help: T("sidebar.help"),
          onPress: view.Handler(() => {
            Dialog.Open("overlay");
            void overlayBody.load();
          }),
        },
        [
          icon("file-document", { size: 14, color: "text-weak" }),
          text(T("menu.notes"), { size: 13, color: "text-base" }),
        ],
      ),
  });

  /* ---------- load triggers ---------- */

  function panelVisible(): boolean {
    const state = Layout.PanelState("notes");
    return state === "visible" || state === "selected";
  }

  let panelDirty = true;

  Sessions.RoutedChanged.Connect(() => {
    panelDirty = true;
    if (panelVisible()) void panelBody.load();
  });

  Server.Connected.Connect(() => {
    panelDirty = true;
    if (panelVisible()) void panelBody.load();
    if (Dialog.IsOpen("overlay")) void overlayBody.load();
  });

  // Keep the overlay's server picker current when the server list changes.
  Servers.Changed.Connect(() => {
    renderSig.Fire();
  });

  // Resolve the OS user once for the form, and load the panel if its tab
  // survived the reload.
  task.spawn(() => {
    void panelBody.ensureWhoami();
    if (panelVisible()) void panelBody.load();
  });
});