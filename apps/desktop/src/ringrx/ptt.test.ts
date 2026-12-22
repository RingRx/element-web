/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
    const appHandlers: Record<string, (() => void)[]> = {};
    const powerHandlers: Record<string, () => void> = {};
    const shortcuts = new Map<string, () => void>();
    const sent: unknown[] = [];
    const webContents = { send: vi.fn((_ch: string, msg: unknown) => sent.push(msg)) };
    const mainWindow = { isFocused: vi.fn(() => false), isDestroyed: () => false, webContents };
    const windows: { state: string; shown: number; hidden: number }[] = [];
    return {
        appHandlers,
        powerHandlers,
        shortcuts,
        sent,
        webContents,
        mainWindow,
        windows,
        ipc: {} as Record<string, (...a: unknown[]) => void>,
    };
});

vi.mock("electron", () => ({
    app: {
        whenReady: () => Promise.resolve(),
        on: (ev: string, cb: () => void) => (m.appHandlers[ev] ??= []).push(cb),
    },
    ipcMain: { on: (ch: string, cb: (...a: unknown[]) => void) => (m.ipc[ch] = cb) },
    powerMonitor: { on: (ev: string, cb: () => void) => (m.powerHandlers[ev] = cb) },
    globalShortcut: {
        register: (acc: string, cb: () => void) => {
            if (acc === "Ctrl+Taken") return false;
            if (acc === "nonsense") throw new Error("bad accelerator");
            m.shortcuts.set(acc, cb);
            return true;
        },
        unregister: (acc: string) => m.shortcuts.delete(acc),
        unregisterAll: () => m.shortcuts.clear(),
    },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    BrowserWindow: class {
        private w = { state: "", shown: 0, hidden: 0 };
        public constructor() {
            m.windows.push(this.w);
        }
        public isDestroyed = (): boolean => false;
        public setAlwaysOnTop(): void {}
        public setVisibleOnAllWorkspaces(): void {}
        public setIgnoreMouseEvents(): void {}
        public loadURL(url: string): Promise<void> {
            this.w.state = decodeURIComponent(url);
            return Promise.resolve();
        }
        public showInactive(): void {
            this.w.shown++;
        }
        public hide(): void {
            this.w.hidden++;
        }
    },
}));

(globalThis as { mainWindow?: unknown }).mainWindow = m.mainWindow;
const { overlayState } = await import("./ptt.js");
await Promise.resolve();

const fromPage = (msg: unknown, sender: unknown = m.webContents): void => m.ipc["ringrx-ptt"]({ sender }, msg);

describe("push-to-talk in the desktop shell", () => {
    beforeEach(() => {
        m.sent.length = 0;
        m.mainWindow.isFocused.mockReturnValue(false);
    });

    it("registers the global keys while the window is not focused, and says which failed", () => {
        fromPage({
            t: "bindings",
            bindings: [
                { id: "talk", accelerator: "Ctrl+Alt+1" },
                { id: "busy", accelerator: "Ctrl+Taken" },
                { id: "bad", accelerator: "nonsense" },
            ],
        });
        expect([...m.shortcuts.keys()]).toEqual(["Ctrl+Alt+1"]);
        expect(m.sent).toContainEqual({ t: "bound", failed: ["busy", "bad"] });
        m.shortcuts.get("Ctrl+Alt+1")!();
        expect(m.sent).toContainEqual({ t: "hotkey", id: "talk" });
    });

    it("leaves the keys to the page while the window is focused", () => {
        fromPage({ t: "bindings", bindings: [{ id: "talk", accelerator: "Ctrl+Alt+1" }] });
        m.mainWindow.isFocused.mockReturnValue(true);
        for (const cb of m.appHandlers["browser-window-focus"]) cb();
        expect(m.shortcuts.size).toBe(0);
        m.mainWindow.isFocused.mockReturnValue(false);
        for (const cb of m.appHandlers["browser-window-blur"]) cb();
        expect(m.shortcuts.size).toBe(1);
    });

    it("forces a release when the screen locks or the machine sleeps", () => {
        m.powerHandlers["lock-screen"]();
        m.powerHandlers["suspend"]();
        expect(m.sent).toEqual([{ t: "release" }, { t: "release" }]);
    });

    it("shows the on-air overlay, escaped, and hides it", () => {
        fromPage({ t: "overlay", mode: "on_air", text: "ON AIR → Ward <4>", detail: "listening for silence" });
        expect(overlayState()).toEqual({ mode: "on_air", text: "ON AIR → Ward <4>", detail: "listening for silence" });
        const w = m.windows.at(-1)!;
        expect(w.state).toContain("ON AIR → Ward &#60;4&#62;");
        expect(w.state).not.toContain("<4>");
        expect(w.shown).toBe(1);
        fromPage({ t: "overlay", mode: "hidden", text: "" });
        expect(w.hidden).toBe(1);
    });

    it("listens only to the main window", () => {
        fromPage({ t: "bindings", bindings: [] });
        fromPage({ t: "bindings", bindings: [{ id: "x", accelerator: "Ctrl+Alt+9" }] }, { other: true });
        expect(m.shortcuts.size).toBe(0);
    });
});
