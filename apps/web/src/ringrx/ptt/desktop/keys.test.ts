/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import { accelerator, allowed, clashes, keyName, loadBindings, mainKey, saveBindings, type Binding } from "./keys";

const key = (
    code: string,
    mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {},
) => ({
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...mods,
});

describe("PTT key bindings", () => {
    it("writes key presses as Electron accelerators", () => {
        expect(accelerator(key("Digit1", { ctrlKey: true, altKey: true }))).toBe("Ctrl+Alt+1");
        expect(accelerator(key("KeyQ", { metaKey: true, shiftKey: true }))).toBe("Shift+Super+Q");
        expect(accelerator(key("F13"))).toBe("F13");
        expect(accelerator(key("Numpad5", { ctrlKey: true }))).toBe("Ctrl+num5");
        expect(accelerator(key("ControlLeft", { ctrlKey: true }))).toBeNull(); // only a modifier so far
        expect(keyName("IntlBackslash")).toBeNull();
        expect(mainKey("Ctrl+Alt+1")).toBe("1");
    });

    it("refuses keys that typing would press", () => {
        expect(allowed("Ctrl+Alt+1").ok).toBe(true);
        expect(allowed("Super+P").ok).toBe(true);
        expect(allowed("F15").ok).toBe(true);
        expect(allowed("F5").ok).toBe(false);
        expect(allowed("Q").ok).toBe(false);
        expect(allowed("Shift+Q").ok).toBe(false);
        expect(allowed("Space").ok).toBe(false);
    });

    it("finds the same keys bound twice", () => {
        const b = (id: string, keys: string): Binding => ({ id, action: "talk", keys });
        expect(clashes([b("a", "Ctrl+1"), b("b", "Ctrl+2"), b("c", "Ctrl+1")])).toEqual(["c"]);
    });

    it("keeps the bindings per machine, and ignores what it cannot read", () => {
        const store = new Map<string, string>();
        const storage = {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => void store.set(k, v),
        };
        const bindings: Binding[] = [
            { id: "1", action: "talk", keys: "Ctrl+Alt+T" },
            { id: "2", action: "talk_room", room: "!ward:rrx.test", keys: "Ctrl+Alt+1" },
        ];
        saveBindings(storage, bindings);
        expect(loadBindings(storage)).toEqual(bindings);
        store.set(
            "ringrx_ptt_hotkeys",
            JSON.stringify([
                { id: "3", action: "talk_room", keys: "Ctrl+1" },
                { id: "4", action: "fly" },
            ]),
        );
        expect(loadBindings(storage)).toEqual([]); // a room action without a room, an unknown action
        store.set("ringrx_ptt_hotkeys", "{not json");
        expect(loadBindings(storage)).toEqual([]);
        expect(loadBindings(undefined)).toEqual([]);
    });
});
