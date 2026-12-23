/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Puts the parts together for one signed-in client: the session, the microphone, the speaker and the
 * cues. The UI talks to this, never to the parts. One per client: a new sign-in stops the old one.
 *
 * Talking: hold (press, then release) or tap-VAD (one tap; the VAD closes the press, at the latest
 * after vad_max_s; ptt-desktop-hotkeys.md §4). Before the first frame the room must be the selected
 * one on the server (SPEC §5.1), so a press in another room selects it and waits for the answer.
 */

import type { MatrixClient } from "matrix-js-sdk/src/matrix";

import { Capture, captureSupported } from "./audio/capture";
import { playCue } from "./audio/cues";
import { Playout, playoutSupported } from "./audio/playout";
import { pttCredentials } from "./connect";
import type { Participation } from "./protocol/control";
import { Session, type State } from "./session/session";
import { makeConnector } from "./transport/transport";

const SELECT_WAIT_MS = 2000;
/** A held press with no speech this long ends: its key's release was probably lost. */
const HELD_QUIET_MS = 10000;

/** A browser-generated ID per installation (SPEC §3 device_id), kept in local storage. */
function installationId(): string {
    const key = "ringrx_ptt_device_id";
    try {
        const known = localStorage.getItem(key);
        if (known) return known;
        const fresh = crypto.randomUUID();
        localStorage.setItem(key, fresh);
        return fresh;
    } catch {
        return crypto.randomUUID();
    }
}

export interface ControllerState extends State {
    /** The browser cannot capture or play PTT audio (no WebCodecs Opus, no AudioWorklet). */
    unsupported: boolean;
    /** The microphone was refused. */
    micDenied: boolean;
    /** The microphone opened, or not, but the audio could not start (no worklet, no encoder). */
    audioFailed: boolean;
    /** A tap-VAD press is open. */
    vadOpen: boolean;
}

export class Controller {
    public readonly session: Session;
    private readonly capture = new Capture();
    private readonly playout = new Playout();
    private unsupported = false;
    private micDenied = false;
    private audioFailed = false;
    private vadOpen = false;
    private vadCap?: ReturnType<typeof setTimeout>;
    private pressing = false;
    private snapshot?: ControllerState;
    private lastSession?: State;
    private listeners = new Set<() => void>();

    public constructor(public readonly client: MatrixClient) {
        this.session = new Session({
            connect: makeConnector({ log: (m, e) => console.debug(`[ptt] ${m}`, e ?? "") }),
            credentials: () => pttCredentials(client),
            deviceId: installationId(),
            platform: (window as { electron?: unknown }).electron ? "desktop" : "web",
            app: "ringrx-chat-web",
            clock: {
                now: Date.now,
                setTimeout: (f, ms) => setTimeout(f, ms),
                clearTimeout: (h) => clearTimeout(h as number),
            },
            player: this.playout,
            cue: (kind) => {
                const { ctx, out } = this.playout.output();
                playCue(ctx, out, kind);
                if (kind === "busy" || kind === "refused" || kind === "revoked") this.stopMic();
            },
            log: (m, e) => console.debug(`[ptt] ${m}`, e ?? ""),
        });
        this.session.subscribe(() => this.notify());
        void Promise.all([captureSupported(), playoutSupported()]).then(([c, p]) => {
            this.unsupported = !c || !p;
            this.touched();
        });
    }

    public start(): void {
        this.session.start();
    }

    public stop(): void {
        this.stopMic();
        this.session.stop();
        this.capture.close();
        this.playout.close();
    }

    public subscribe = (fn: () => void): (() => void) => {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    };

    private notify(): void {
        for (const fn of this.listeners) fn();
    }

    public getState = (): ControllerState => {
        const s = this.session.getState();
        if (!this.snapshot || this.lastSession !== s) {
            this.lastSession = s;
            this.snapshot = {
                ...s,
                unsupported: this.unsupported,
                micDenied: this.micDenied,
                audioFailed: this.audioFailed,
                vadOpen: this.vadOpen,
            };
        }
        return this.snapshot;
    };

    /** Something of the controller's own changed. */
    private touched(): void {
        this.snapshot = undefined;
        this.notify();
    }

    // ---- talking ----

    /** Selects room on the server and waits for its answer. */
    public async select(room: string): Promise<boolean> {
        if (this.session.getState().selected === room) return true;
        this.session.select(room);
        const end = Date.now() + SELECT_WAIT_MS;
        while (Date.now() < end) {
            await new Promise((r) => setTimeout(r, 25));
            if (this.session.getState().selected === room) return true;
        }
        return false;
    }

    /**
     * Starts talking in room.
     * - tap: a tap started it (a global key, or Shift+click): it ends by itself, by the VAD where the
     *   room allows hands-free, else as a toggle; in both cases at the latest after vad_max_s
     *   (ptt-desktop-hotkeys.md §4.2).
     * - direct: talk to room through its voice target without changing the selection (§5), when a
     *   key is bound to it; else the room is selected first.
     * A held press with no speech for HELD_QUIET_MS ends too: a key whose release was lost (§4.3).
     */
    public async press(room: string, tap = false, direct = false): Promise<void> {
        if (this.pressing || this.unsupported) return;
        this.pressing = true;
        try {
            const target = direct ? this.roomTargets.get(room) : undefined;
            if (target === undefined && !(await this.select(room))) return;
            try {
                await this.capture.open();
                this.micDenied = this.audioFailed = false;
            } catch (e) {
                // Only a refusal is the user's to fix; anything else is ours (logged, no PHI).
                const name = (e as { name?: string })?.name;
                if (name === "NotAllowedError" || name === "SecurityError") this.micDenied = true;
                else {
                    this.audioFailed = true;
                    console.error("[ptt] the audio could not start", e);
                }
                this.touched();
                return;
            }
            if (!this.pressing) return; // let go while the microphone opened
            const info = this.session.getState().rooms.get(room);
            const vadClose = tap && !!info?.allow_vad_close;
            if (!this.session.pressTalk(target)) return;
            this.capture.start(
                {
                    packet: (p, voice) => {
                        this.session.audio(p, voice);
                        if (this.session.talkStopped()) this.stopMic();
                        else if (!tap && this.capture.vad.quietMs() >= HELD_QUIET_MS) this.release(false);
                    },
                    vadClose: () => this.release(true),
                },
                vadClose,
            );
            if (tap) {
                this.vadOpen = true;
                this.vadCap = setTimeout(() => this.release(vadClose), this.session.vadMaxS() * 1000);
                this.touched();
            }
        } finally {
            if (!this.vadOpen && !this.session.getState().talking) this.pressing = false;
        }
    }

    /** Voice targets for rooms that keys talk into directly: room → target id (1–30). */
    private roomTargets = new Map<string, number>();

    /** Registers a voice target for each room (at most 30), and drops the others. */
    public setRoomTargets(rooms: string[]): void {
        const wanted = [...new Set(rooms)].slice(0, 30);
        for (const [room, id] of this.roomTargets) {
            if (!wanted.includes(room)) {
                this.session.setTarget(id, []);
                this.roomTargets.delete(room);
            }
        }
        for (const room of wanted) {
            if (this.roomTargets.has(room)) continue;
            const used = new Set(this.roomTargets.values());
            const id = Array.from({ length: 30 }, (_, i) => i + 1).find((n) => !used.has(n))!;
            this.roomTargets.set(room, id);
            this.session.setTarget(id, [room]);
        }
    }

    /** Stops talking. vadClosed: the VAD ended it (the frame says so: SPEC §6.6). */
    public release(vadClosed = false): void {
        if (!this.pressing && !this.vadOpen) return;
        this.pressing = false;
        clearTimeout(this.vadCap);
        const wasVad = this.vadOpen;
        this.vadOpen = false;
        this.touched();
        // The packets still in the encoder go out first, then END.
        void this.capture.stop().then(() => this.session.releaseTalk(vadClosed && wasVad));
    }

    /** A tap: one opens (hands-free, or a toggle), another closes it early. */
    public toggle(room: string, direct = false): void {
        if (this.vadOpen) this.release(false);
        else void this.press(room, true, direct);
    }

    private stopMic(): void {
        if (!this.pressing && !this.vadOpen) return;
        this.release(false);
    }

    // ---- the rest goes through the session (control) and the caller writes the Matrix state ----

    public participation(room: string, state: Participation): void {
        this.session.participation(room, state);
    }
}

let current: Controller | undefined;

/** The controller of the signed-in client, started on first use. */
export function controllerFor(client: MatrixClient): Controller {
    if (current?.client !== client) {
        current?.stop();
        current = new Controller(client);
        current.start();
    }
    return current;
}

export function currentController(): Controller | undefined {
    return current;
}

export function stopController(): void {
    current?.stop();
    current = undefined;
}
