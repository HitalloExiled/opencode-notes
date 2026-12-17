// Notes window half (Psychoscript): the side panel, the global overlay dialog,
// the add/edit form and the injection-settings dialog, plus the command, the
// session-panel menu item and the shell slots. One implementation per surface
// (body.js) keeps the panel and the overlay in parity; this file wires them to
// the host, the load triggers and the locale.
//
// Static-title contributions (command, menu item, panel, dialogs) are
// re-registered on locale change (withdraw + re-add, the official pattern).
// Popovers and slots have dynamic render functions and are registered once.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const { createRpc } = require("./rpc");
const { createNotesBody } = require("./body");
const { createNotesForm } = require("./form");
const { createNotesSettings } = require("./settings");

module.exports = plugin.defineWindow((ctx) => {
    const { Sessions, Server, Servers, Store, Dialog, Layout, I18n } = ctx.services;

    const T = (key, args) => I18n.T(key, args);

    /* ---------- bound servers ---------- */

    // The panel binds to the routed session's server; the overlay picks its
    // own server (persisted across windows and restarts), falling back to the
    // window's current server.
    const overlayServer = Store.Value("overlay-server", "");

    function getPanelServer() {
        const routed = Sessions.Routed();
        return routed ? routed.serverId : null;
    }

    function getOverlayServer() {
        const stored = overlayServer.Get();
        if (stored) return stored;
        return Servers.Current() ?? null;
    }

    function currentProjectPath() {
        const routed = Sessions.Routed();
        return routed ? routed.directory ?? "" : "";
    }

    /* ---------- shared render state ---------- */

    // How note bodies display; shared by both surfaces, carried across a
    // hot reload.
    const renderMode = { mode: "markdown" };
    const renderSig = ctx.CreateSignal();
    ctx.BindHotState(
        () => ({ renderMode: renderMode.mode }),
        (saved) => {
            if (saved && (saved.renderMode === "markdown" || saved.renderMode === "raw")) {
                renderMode.mode = saved.renderMode;
            }
        }
    );

    /* ---------- surfaces ---------- */

    const panelApi = createRpc(Server, getPanelServer);
    const overlayApi = createRpc(Server, getOverlayServer);

    // The form is created after the bodies but referenced by their openAdd /
    // openEdit closures; setup finishes before any handler can run.
    let form;

    const panelBody = createNotesBody({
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

    const overlayBody = createNotesBody({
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

    const settings = createNotesSettings({
        ctx,
        getServer: getOverlayServer,
        onClosed: () => {
            // Back to the overlay: settings was opened from its header, and
            // Dialog.Open closed the overlay when it opened.
            Dialog.Open("overlay");
        },
    });

    /* ---------- registration ---------- */

    let commandReg = null;
    let menuItemReg = null;
    let panelReg = null;
    let overlayReg = null;
    let settingsReg = null;
    let formReg = null;

    function openPanel(sessionId) {
        Layout.OpenPanel("notes", sessionId ? { sessionId } : undefined);
    }

    function formDialogSpec() {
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
    function refreshFormDialog() {
        if (formReg != null) formReg.Withdraw();
        formReg = ctx.AddDialog(formDialogSpec());
    }

    function register() {
        if (commandReg != null) commandReg.Withdraw();
        if (menuItemReg != null) menuItemReg.Withdraw();
        if (panelReg != null) panelReg.Withdraw();
        if (overlayReg != null) overlayReg.Withdraw();
        if (settingsReg != null) settingsReg.Withdraw();
        if (formReg != null) formReg.Withdraw();
        commandReg = null;
        menuItemReg = null;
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

        menuItemReg = ctx.AddMenuItem({
            menu: "session.panel",
            id: "notes",
            // Native panel actions use orders 10-30; plugin tabs go after them.
            order: 41,
            title: T("menu.notes"),
            icon: "file-document",
            run: () => {
                openPanel();
            },
        });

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
    // host mounts the slot inside the menu, only while it is open.
    const MENU_ROW = Object.freeze({
        w: "full",
        gap: 8,
        align: "center",
        py: 6,
        px: 8,
        radius: 6,
        hover: "surface-hover",
        press: "surface-press",
    });

    ctx.AddSlot({
        id: "location-menu",
        at: "session.location.menu",
        render: (view, props) =>
            ui.row(
                MENU_ROW,
                {
                    key: "notes-location-entry",
                    focusable: true,
                    label: T("menu.notes"),
                    onPress: view.Handler(() => openPanel(props.sessionId)),
                },
                [
                    ui.icon("file-document", { size: 14, color: "text-weak" }),
                    ui.text(T("menu.notes"), { size: 13, color: "text-base" }),
                ]
            ),
    });

    // The header pill: a small button in the timeline's title row that opens
    // the global overlay. No counter (the count machinery died with it).
    ctx.AddSlot({
        id: "header-pill",
        at: "session.header",
        order: -5,
        render: (view, props) => {
            if (props.active !== true) return null;
            return ui.button({
                key: "notes-header-pill",
                text: T("menu.notes"),
                size: "small",
                variant: "ghost-muted",
                onPress: view.Handler(() => {
                    Dialog.Open("overlay");
                    void overlayBody.load();
                }),
            });
        },
    });

    /* ---------- load triggers ---------- */

    function panelVisible() {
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