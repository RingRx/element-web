/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Key bindings at work (ptt-desktop-hotkeys.md, W6). In the window, on the web and the desktop
 * alike, a talk key is held: it talks while it is down, because the page sees the release. On the
 * desktop, while the window is not in front, the same keys are global (apps/desktop/src/ringrx/
 * ptt.ts), and a talk key is a tap: the VAD ends it, or a second tap, or the cap (§4). The desktop
 * also forces a release when the screen locks, and shows the on-air overlay.
 */

import type { Controller, ControllerState } from "../controller";
import { accelerator, loadBindings, saveBindings, type Binding } from "./keys";

/** Element's IPC bridge on the desktop (preload.cts); missing on the web. */
interface ElectronBridge {
    on(channel: string, listener: (event: unknown, msg: Record<string, unknown>) => void): void;
    send(channel: string, msg: Record<string, unknown>): void;
}

function bridge(): ElectronBridge | undefined {
    return (window as { electron?: ElectronBridge }).electron;
}

type Listener = () => void;

export class Hotkeys {
    private bindings: Binding[];
    private failed = new Set<string>();
    private held?: { binding: Binding; key: string };
    private listeners = new Set<Listener>();
    private lastOverlay = "";
    private stops: (() => void)[] = [];

    public constructor(
        private readonly controller: Controller,
        private readonly storage: Storage | undefined = globalThis.localStorage,
    ) {
        this.bindings = loadBindings(storage);
    }

    /** Whether global keys and the overlay exist here (the desktop app). */
    public get desktop(): boolean {
        return !!bridge();
    }

    public start(): void {
        const down = (e: KeyboardEvent): void => this.keyDown(e);
        const up = (e: KeyboardEvent): void => this.keyUp(e);
        const blur = (): void => this.letGo();
        window.addEventListener("keydown", down, true);
        window.addEventListener("keyup", up, true);
        window.addEventListener("blur", blur);
        this.stops.push(() => {
            window.removeEventListener("keydown", down, true);
            window.removeEventListener("keyup", up, true);
            window.removeEventListener("blur", blur);
        });
        const electron = bridge();
        if (electron) {
            electron.on("ringrx-ptt-event", (_e, msg) => this.fromDesktop(msg));
            this.stops.push(this.controller.subscribe(() => this.overlay(this.controller.getState())));
        }
        this.apply();
    }

    public stop(): void {
        for (const s of this.stops) s();
        this.stops = [];
        bridge()?.send("ringrx-ptt", { t: "bindings", bindings: [] });
        bridge()?.send("ringrx-ptt", { t: "overlay", mode: "hidden", text: "" });
    }

    // ---- what the settings show ----

    public subscribe(fn: Listener): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    public getBindings(): Binding[] {
        return this.bindings;
    }

    /** Bindings the desktop could not make global (another app has the keys). */
    public getFailed(): ReadonlySet<string> {
        return this.failed;
    }

    public setBindings(bindings: Binding[]): void {
        this.bindings = bindings;
        saveBindings(this.storage, bindings);
        this.apply();
    }

    private changed(): void {
        for (const fn of this.listeners) fn();
    }

    /** Voice targets for the room keys, and the global keys on the desktop. */
    private apply(): void {
        this.controller.setRoomTargets(this.bindings.filter((b) => b.action === "talk_room").map((b) => b.room!));
        this.failed.clear();
        bridge()?.send("ringrx-ptt", {
            t: "bindings",
            bindings: this.bindings.map((b) => ({ id: b.id, accelerator: b.keys })),
        });
        this.changed();
    }

    // ---- in the window: held keys ----

    private keyDown(e: KeyboardEvent): void {
        // The field where a key is being bound: its keys are not actions.
        if ((e.target as HTMLElement | null)?.dataset?.ringrxPttKeys !== undefined) return;
        if (e.repeat) {
            if (this.held) e.preventDefault();
            return;
        }
        const accel = accelerator(e);
        const binding = accel ? this.bindings.find((b) => b.keys === accel) : undefined;
        if (!binding) return;
        e.preventDefault();
        e.stopPropagation();
        if (binding.action === "talk" || binding.action === "talk_room") {
            if (this.held) return; // first key wins (§3)
            const room = this.roomOf(binding);
            if (!room) return;
            this.held = { binding, key: e.code };
            void this.controller.press(room, false, binding.action === "talk_room");
        } else {
            this.act(binding);
        }
    }

    private keyUp(e: KeyboardEvent): void {
        // Letting go of the key, or of one of its modifiers, ends it.
        if (!this.held) return;
        if (e.code === this.held.key || /^(Control|Alt|Shift|Meta|OS)/.test(e.code)) this.letGo();
    }

    private letGo(): void {
        if (!this.held) return;
        this.held = undefined;
        this.controller.release();
    }

    // ---- outside the window: taps from the desktop ----

    private fromDesktop(msg: Record<string, unknown>): void {
        if (msg.t === "hotkey") {
            const binding = this.bindings.find((b) => b.id === msg.id);
            if (!binding) return;
            if (binding.action === "talk" || binding.action === "talk_room") {
                const room = this.roomOf(binding);
                if (room) this.controller.toggle(room, binding.action === "talk_room");
            } else {
                this.act(binding);
            }
        } else if (msg.t === "release") {
            // The screen locked or the machine went to sleep: nothing stays on air.
            this.held = undefined;
            this.controller.release();
        } else if (msg.t === "bound" && Array.isArray(msg.failed)) {
            this.failed = new Set(msg.failed.filter((x): x is string => typeof x === "string"));
            this.changed();
        }
    }

    private act(binding: Binding): void {
        if (binding.action === "select_room" && binding.room) void this.controller.select(binding.room);
        if (binding.action === "stop") this.controller.release();
    }

    private roomOf(binding: Binding): string | undefined {
        return binding.action === "talk" ? this.controller.getState().selected : binding.room;
    }

    // ---- the on-air overlay (desktop) ----

    private overlay(state: ControllerState): void {
        if (!this.bindings.length) return;
        const name = (id?: string): string => (id && this.controller.client.getRoom(id)?.name) || "no room selected";
        let msg: Record<string, unknown>;
        const t = state.talking;
        if (t && (t.state === "granted" || t.state === "requesting")) {
            msg = {
                mode: "on_air",
                text: `ON AIR → ${name(t.room)}`,
                detail: state.vadOpen ? "hands-free: stops when you stop talking" : undefined,
            };
        } else if (t) {
            msg = { mode: "busy", text: `${name(t.room)}: ${t.state === "busy" ? "busy" : "not on air"}` };
        } else if (state.hearing) {
            const speaker = this.controller.client.getRoom(state.hearing.room)?.getMember(state.hearing.speaker)?.name;
            msg = { mode: "hearing", text: `${speaker ?? state.hearing.speaker} → ${name(state.hearing.room)}` };
        } else if (state.status === "connected") {
            msg = { mode: "selected", text: `Selected: ${name(state.selected)}` };
        } else {
            msg = { mode: "hidden", text: "" };
        }
        const key = JSON.stringify(msg);
        if (key === this.lastOverlay) return;
        this.lastOverlay = key;
        bridge()?.send("ringrx-ptt", { t: "overlay", ...msg });
    }
}

let current: Hotkeys | undefined;

/** The bindings of the signed-in client's controller; a new controller gets new ones. */
export function startHotkeys(controller: Controller): Hotkeys {
    if (current && (current as unknown as { controller: Controller }).controller !== controller) {
        current.stop();
        current = undefined;
    }
    if (!current) {
        current = new Hotkeys(controller);
        current.start();
    }
    return current;
}

export function currentHotkeys(): Hotkeys | undefined {
    return current;
}

export function stopHotkeys(): void {
    current?.stop();
    current = undefined;
}
