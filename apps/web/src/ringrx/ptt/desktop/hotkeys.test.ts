// @vitest-environment happy-dom
/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Controller, ControllerState } from "../controller";
import { Hotkeys } from "./hotkeys";
import type { Binding } from "./keys";

const WARD = "!ward:rrx.test";
const ICU = "!icu:rrx.test";

function fakeController() {
    const listeners = new Set<() => void>();
    let state = {
        status: "connected",
        selected: WARD,
        rooms: new Map(),
        presence: new Map(),
        waiting: 0,
    } as unknown as ControllerState;
    const c = {
        press: vi.fn(async () => {}),
        release: vi.fn(),
        toggle: vi.fn(),
        select: vi.fn(async () => true),
        setRoomTargets: vi.fn(),
        subscribe: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        getState: () => state,
        client: {
            getRoom: (id: string) => ({ name: id === WARD ? "Ward 4" : "ICU", getMember: () => ({ name: "Bob" }) }),
        },
        set(patch: Partial<ControllerState>) {
            state = { ...state, ...patch };
            for (const fn of listeners) fn();
        },
    };
    return c;
}

function storage(bindings: Binding[]): Storage {
    const m = new Map([["ringrx_ptt_hotkeys", JSON.stringify(bindings)]]);
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as Storage;
}

const BINDINGS: Binding[] = [
    { id: "talk", action: "talk", keys: "Ctrl+Alt+T" },
    { id: "icu", action: "talk_room", room: ICU, keys: "Ctrl+Alt+2" },
    { id: "sel", action: "select_room", room: ICU, keys: "Ctrl+Alt+S" },
    { id: "stop", action: "stop", keys: "F13" },
];

const down = (code: string, mods: KeyboardEventInit = {}, target: EventTarget = window): KeyboardEvent => {
    const e = new KeyboardEvent("keydown", {
        code,
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
        ...mods,
    });
    target.dispatchEvent(e);
    return e;
};
const up = (code: string): void => void window.dispatchEvent(new KeyboardEvent("keyup", { code, bubbles: true }));

let desktopListener: ((e: unknown, msg: Record<string, unknown>) => void) | undefined;
const sent: Record<string, unknown>[] = [];

describe("push-to-talk keys", () => {
    let hotkeys: Hotkeys | undefined;
    afterEach(() => {
        hotkeys?.stop();
        delete (window as { electron?: unknown }).electron;
        sent.length = 0;
    });

    describe("in the window", () => {
        let c: ReturnType<typeof fakeController>;
        beforeEach(() => {
            c = fakeController();
            hotkeys = new Hotkeys(c as unknown as Controller, storage(BINDINGS));
            hotkeys.start();
        });

        it("talks while a talk key is held, and stops when it or a modifier is let go", () => {
            const e = down("KeyT");
            expect(e.defaultPrevented).toBe(true);
            expect(c.press).toHaveBeenCalledWith(WARD, false, false);
            down("KeyT", { repeat: true });
            expect(c.press).toHaveBeenCalledTimes(1);
            up("AltLeft");
            expect(c.release).toHaveBeenCalledTimes(1);
        });

        it("talks straight into a room through its key, and the first key wins", () => {
            expect(c.setRoomTargets).toHaveBeenCalledWith([ICU]);
            down("Digit2");
            down("KeyT");
            expect(c.press).toHaveBeenCalledTimes(1);
            expect(c.press).toHaveBeenCalledWith(ICU, false, true);
            up("Digit2");
            expect(c.release).toHaveBeenCalledTimes(1);
        });

        it("selects and stops, and lets go when the window loses focus", () => {
            down("KeyS");
            expect(c.select).toHaveBeenCalledWith(ICU);
            down("F13", { ctrlKey: false, altKey: false });
            expect(c.release).toHaveBeenCalledTimes(1);
            down("KeyT");
            window.dispatchEvent(new Event("blur"));
            expect(c.release).toHaveBeenCalledTimes(2);
        });

        it("leaves other keys alone, and the field where keys are bound", () => {
            const plain = down("KeyT", { ctrlKey: false, altKey: false });
            expect(plain.defaultPrevented).toBe(false);
            const field = document.createElement("input");
            field.dataset.ringrxPttKeys = "";
            document.body.append(field);
            down("KeyT", {}, field);
            expect(c.press).not.toHaveBeenCalled();
        });
    });

    describe("on the desktop", () => {
        let c: ReturnType<typeof fakeController>;
        beforeEach(() => {
            (window as { electron?: unknown }).electron = {
                on: (_ch: string, fn: typeof desktopListener) => (desktopListener = fn),
                send: (_ch: string, msg: Record<string, unknown>) => sent.push(msg),
            };
            c = fakeController();
            hotkeys = new Hotkeys(c as unknown as Controller, storage(BINDINGS));
            hotkeys.start();
        });

        it("gives the desktop the keys to make global", () => {
            expect(hotkeys!.desktop).toBe(true);
            expect(sent[0]).toEqual({
                t: "bindings",
                bindings: BINDINGS.map((b) => ({ id: b.id, accelerator: b.keys })),
            });
        });

        it("taps from outside the window: talk keys toggle, the room key goes straight to its room", () => {
            desktopListener!(null, { t: "hotkey", id: "talk" });
            expect(c.toggle).toHaveBeenCalledWith(WARD, false);
            desktopListener!(null, { t: "hotkey", id: "icu" });
            expect(c.toggle).toHaveBeenCalledWith(ICU, true);
            desktopListener!(null, { t: "hotkey", id: "nope" });
            expect(c.toggle).toHaveBeenCalledTimes(2);
        });

        it("lets go when the screen locks, and shows which keys another app has", () => {
            desktopListener!(null, { t: "release" });
            expect(c.release).toHaveBeenCalled();
            desktopListener!(null, { t: "bound", failed: ["icu"] });
            expect([...hotkeys!.getFailed()]).toEqual(["icu"]);
        });

        it("keeps the on-air overlay up to date, without repeating itself", () => {
            sent.length = 0;
            c.set({ talking: { room: ICU, press: 1, state: "granted" } });
            c.set({ talking: { room: ICU, press: 1, state: "granted" } });
            c.set({
                talking: undefined,
                hearing: { tx: 1, id: "x", room: WARD, speaker: "@bob:rrx.test", replay: false },
            });
            c.set({ hearing: undefined });
            expect(sent).toEqual([
                { t: "overlay", mode: "on_air", text: "ON AIR → ICU", detail: undefined },
                { t: "overlay", mode: "hearing", text: "Bob → Ward 4" },
                { t: "overlay", mode: "selected", text: "Selected: Ward 4" },
            ]);
        });
    });
});
