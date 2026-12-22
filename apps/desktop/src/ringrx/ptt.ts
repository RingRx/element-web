/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Push-to-talk on the desktop (ptt-desktop-hotkeys.md §7, W6): the main-process half.
 * The web module (apps/web/src/ringrx/ptt/desktop/) does everything else; this only does what a
 * page cannot:
 *
 *   - global keys: Electron's globalShortcut, registered only while the window is not focused (in
 *     the window the page sees the keys itself, releases included, so holding works there).
 *     globalShortcut reports presses only, so a global talk key is tap-to-talk with VAD close;
 *   - a forced release when the screen locks or the machine sleeps (§3: lost key-up);
 *   - the on-air overlay: a small always-on-top window, visible whatever has focus (§3).
 *
 * The page talks to it over two channels of Element's own IPC bridge (preload.cts):
 *   "ringrx-ptt"        page → here: {t: "bindings", bindings: [{id, accelerator}]}, {t: "overlay", ...}
 *   "ringrx-ptt-event"  here → page: {t: "hotkey", id}, {t: "release"}, {t: "bound", failed: [id]}
 */

import { BrowserWindow, app, globalShortcut, ipcMain, powerMonitor, screen } from "electron";

interface Binding {
    id: string;
    accelerator: string;
}

export interface OverlayState {
    /** hidden: nothing to show. */
    mode: "hidden" | "selected" | "on_air" | "busy" | "hearing";
    text: string;
    detail?: string;
}

let bindings: Binding[] = [];
/** What globalShortcut holds now: not always the current bindings (they may have changed). */
let registered: string[] = [];
let overlay: BrowserWindow | null = null;
let lastOverlay: OverlayState = { mode: "hidden", text: "" };

function send(msg: Record<string, unknown>): void {
    const win = global.mainWindow;
    if (win && !win.isDestroyed()) win.webContents.send("ringrx-ptt-event", msg);
}

/** Registers the global keys (window not focused), or removes them (window focused). */
function sync(): void {
    const focused = !!global.mainWindow?.isFocused();
    for (const accelerator of registered) globalShortcut.unregister(accelerator);
    registered = [];
    if (focused || bindings.length === 0) return;
    const failed: string[] = [];
    for (const b of bindings) {
        try {
            if (globalShortcut.register(b.accelerator, () => send({ t: "hotkey", id: b.id })))
                registered.push(b.accelerator);
            else failed.push(b.id);
        } catch {
            failed.push(b.id); // not an accelerator Electron knows
        }
    }
    send({ t: "bound", failed });
}

const COLOURS: Record<OverlayState["mode"], string> = {
    hidden: "transparent",
    selected: "#1f2937",
    on_air: "#c1121f",
    busy: "#b45309",
    hearing: "#166534",
};

function overlayHtml(state: OverlayState): string {
    const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:600 14px system-ui,sans-serif}
div{box-sizing:border-box;height:100%;border-radius:10px;padding:6px 14px;color:#fff;background:${COLOURS[state.mode]};
display:flex;flex-direction:column;justify-content:center;-webkit-app-region:drag;user-select:none}
small{font-weight:400;opacity:.85;font-size:12px}
</style></head><body><div>${esc(state.text)}${state.detail ? `<small>${esc(state.detail)}</small>` : ""}</div></body></html>`;
}

function showOverlay(state: OverlayState): void {
    lastOverlay = state;
    if (state.mode === "hidden") {
        overlay?.hide();
        return;
    }
    if (!overlay || overlay.isDestroyed()) {
        const area = screen.getPrimaryDisplay().workArea;
        overlay = new BrowserWindow({
            width: 260,
            height: 52,
            x: area.x + area.width - 280,
            y: area.y + 20,
            frame: false,
            transparent: true,
            resizable: false,
            focusable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            show: false,
            webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, javascript: false },
        });
        overlay.setAlwaysOnTop(true, "screen-saver");
        overlay.setVisibleOnAllWorkspaces(true);
        overlay.setIgnoreMouseEvents(false);
    }
    void overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(overlayHtml(state))}`);
    overlay.showInactive();
}

/** The overlay as it is now (tests). */
export function overlayState(): OverlayState {
    return lastOverlay;
}

/** Wires everything up once the app is ready. Idempotent. */
let started = false;
export function setupRingRxPtt(): void {
    if (started) return;
    started = true;
    ipcMain.on(
        "ringrx-ptt",
        (ev, msg: { t?: string; bindings?: Binding[]; mode?: string; text?: string; detail?: string }) => {
            if (ev.sender !== global.mainWindow?.webContents) return; // only the main window
            if (msg?.t === "bindings" && Array.isArray(msg.bindings)) {
                bindings = msg.bindings
                    .filter(
                        (b) => typeof b?.id === "string" && typeof b?.accelerator === "string" && b.accelerator !== "",
                    )
                    .slice(0, 40);
                sync();
            } else if (msg?.t === "overlay" && typeof msg.mode === "string" && msg.mode in COLOURS) {
                showOverlay({
                    mode: msg.mode as OverlayState["mode"],
                    text: String(msg.text ?? ""),
                    detail: msg.detail,
                });
            }
        },
    );
    void app.whenReady().then(() => {
        // In the window the page sees the keys; outside it, Electron does.
        app.on("browser-window-focus", sync);
        app.on("browser-window-blur", sync);
        for (const ev of ["lock-screen", "suspend", "user-did-resign-active"] as const) {
            powerMonitor.on(ev as "lock-screen", () => send({ t: "release" }));
        }
    });
    app.on("will-quit", () => globalShortcut.unregisterAll());
}

setupRingRxPtt();
