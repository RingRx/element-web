/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One PTT session (SPEC §1): the connection, the rooms, talking, and what is heard. Plain
 * TypeScript: no DOM, no React, no Matrix. Time, the transport, the sign-in and the speaker are
 * given to it, so the tests drive it with a fake clock and a fake server.
 *
 * Receive arbitration (SPEC §8) is the client's: one transmission plays at a time; the others wait
 * (the selected room first, then rx "high", then the oldest), each at most max_defer_s, and nothing
 * plays while the user is talking. Each transmission gets one receipt.
 */

import {
    PROTOCOL_VERSION,
    type ClientMessage,
    type Limits,
    type Participation,
    type ReceiptOutcome,
    type RoomInfo,
    type ServerMessage,
    type TxStart,
} from "../protocol/control";
import {
    FLAG_END,
    FLAG_START,
    FLAG_VAD_CLOSED,
    FLAG_VOICE,
    TARGET_SELECTED,
    encodeUp,
    type Down,
} from "../protocol/frames";

/** How to sign in and where to connect (SPEC §6.1). */
export interface Credentials {
    /** A Matrix OpenID token from the user's homeserver. */
    token: string;
    ws: string; // wss://<matrix host>/_ringrx/ptt/v1/ws
    wt?: string; // https://ptt-<node>.<stack>/_ringrx/ptt/v1/wt, when configured
}

export interface TransportEvents {
    control(msg: ServerMessage): void;
    frame(frame: Down): void;
    closed(reason: string): void;
}

export interface Transport {
    readonly kind: "webtransport" | "websocket";
    send(msg: ClientMessage): void;
    sendFrame(frame: Uint8Array): void;
    close(): void;
}

export type Connector = (creds: Credentials, events: TransportEvents) => Promise<Transport>;

export interface Clock {
    now(): number;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}

/**
 * The speaker. Frames come in the order they arrived, which may not be seq order: reordering by seq
 * (the jitter buffer) is the player's.
 */
export interface Player {
    start(tx: number, info: TxStart): void;
    frame(tx: number, seq: number, payload: Uint8Array): void;
    end(tx: number): void;
    /** Stop at once (the user pressed talk, or the transmission is skipped). */
    stop(tx: number): void;
}

export interface SessionDeps {
    connect: Connector;
    credentials(): Promise<Credentials>;
    deviceId: string;
    platform: "web" | "desktop";
    app: string;
    clock: Clock;
    player: Player;
    /** Tones and cues: "granted", "busy", "refused", "revoked", "warn". Optional. */
    cue?(kind: "granted" | "busy" | "refused" | "revoked" | "warn"): void;
    log?(msg: string, err?: unknown): void;
}

export type Status = "off" | "connecting" | "connected" | "reconnecting" | "failed";

export interface Talking {
    room: string;
    press: number;
    state: "requesting" | "granted" | "busy" | "refused" | "revoked";
    reason?: string;
    by?: string;
    remainingS?: number;
}

export interface Hearing {
    tx: number;
    id: string;
    room: string;
    speaker: string;
    replay: boolean;
}

export interface PttNotice {
    kind: "auto_squelch" | "squelched" | "evicted" | "lifted";
    room: string;
    until?: number;
    by?: string;
    selfLift: boolean;
}

export interface State {
    status: Status;
    error?: string;
    user?: string;
    transport?: Transport["kind"];
    rooms: ReadonlyMap<string, RoomInfo>;
    selected?: string;
    presence: ReadonlyMap<string, { live: string[]; onAir: string[] }>;
    talking?: Talking;
    hearing?: Hearing;
    waiting: number;
    notice?: PttNotice;
}

interface TxRecord {
    info: TxStart;
    frames: Down[];
    seen: Set<number>;
    cursor: number;
    ended: boolean;
    arrived: number;
    state: "pending" | "playing" | "done";
    deferred: boolean;
    receipt?: ReceiptOutcome;
    doneAt?: number;
}

const PING_MS = 20000;
/** How long a frame may wait for its tx_start (SPEC §4.2). */
const EARLY_MS = 1000;
const TICK_MS = 250;
const KEEP_DONE_MS = 60000;
const DEFAULT_LIMITS: Required<Limits> = {
    max_targets: 30,
    freshness_s: 10,
    max_defer_s: 20,
    vad_max_s: 30,
    idle_s: 45,
    max_frame: 1200,
};

export class Session {
    private transport?: Transport;
    private generation = 0;
    private resumeTicket?: string;
    private creds?: Credentials;
    private limits = DEFAULT_LIMITS;
    private rooms = new Map<string, RoomInfo>();
    private presence = new Map<string, { live: string[]; onAir: string[] }>();
    private selected?: string;
    private status: Status = "off";
    private error?: string;
    private user?: string;
    private notice?: PttNotice;
    private txs = new Map<number, TxRecord>();
    /** Frames that came before their tx_start, by tx. */
    private early = new Map<number, { at: number; frames: Down[] }>();
    private playing?: number;
    private press = 0;
    private talking?: Talking & { seq: number; strict: boolean; held: Uint8Array[]; target: number };
    /** Voice targets (SPEC §5.1 target_set): id → its rooms. Sent again after every welcome. */
    private targets = new Map<number, string[]>();
    private pingN = 0;
    private stopPing?: () => void;
    private stopTick?: () => void;
    private retryTimer?: unknown;
    private retryMs = 1000;
    private stopped = true;
    private listeners = new Set<() => void>();
    private snapshot?: State;

    public constructor(private readonly deps: SessionDeps) {}

    // ---- what the UI reads ----

    public subscribe(fn: () => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    public getState(): State {
        if (!this.snapshot) {
            const hearing = this.playing !== undefined ? this.txs.get(this.playing) : undefined;
            this.snapshot = {
                status: this.status,
                error: this.error,
                user: this.user,
                transport: this.transport?.kind,
                rooms: new Map(this.rooms),
                selected: this.selected,
                presence: new Map(this.presence),
                talking: this.talking && {
                    room: this.talking.room,
                    press: this.talking.press,
                    state: this.talking.state,
                    reason: this.talking.reason,
                    by: this.talking.by,
                    remainingS: this.talking.remainingS,
                },
                hearing: hearing && {
                    tx: hearing.info.tx,
                    id: hearing.info.id,
                    room: hearing.info.room,
                    speaker: hearing.info.speaker,
                    replay: !!hearing.info.replay,
                },
                waiting: [...this.txs.values()].filter((r) => r.state === "pending").length,
                notice: this.notice,
            };
        }
        return this.snapshot;
    }

    private changed(): void {
        this.snapshot = undefined;
        for (const fn of this.listeners) fn();
    }

    // ---- connection ----

    public start(): void {
        if (!this.stopped) return;
        this.stopped = false;
        this.status = "connecting";
        this.changed();
        void this.connect();
        this.stopTick = this.repeat(TICK_MS, () => this.pump());
    }

    public stop(): void {
        this.stopped = true;
        this.generation++;
        if (this.transport) {
            this.trySend({ t: "bye" });
            this.transport.close();
        }
        this.transport = undefined;
        this.stopPing?.();
        this.stopTick?.();
        if (this.retryTimer !== undefined) this.deps.clock.clearTimeout(this.retryTimer);
        this.stopPing = this.stopTick = this.retryTimer = undefined;
        if (this.playing !== undefined) this.deps.player.stop(this.playing);
        this.playing = undefined;
        this.txs.clear();
        this.early.clear();
        this.rooms.clear();
        this.presence.clear();
        this.talking = undefined;
        this.selected = undefined;
        this.status = "off";
        this.changed();
    }

    /** Runs fn every ms until the returned function is called. */
    private repeat(ms: number, fn: () => void): () => void {
        let handle: unknown;
        let live = true;
        const run = (): void => {
            if (!live) return;
            fn();
            if (live) handle = this.deps.clock.setTimeout(run, ms);
        };
        handle = this.deps.clock.setTimeout(run, ms);
        return () => {
            live = false;
            this.deps.clock.clearTimeout(handle);
        };
    }

    private async connect(): Promise<void> {
        const gen = ++this.generation;
        try {
            if (!this.resumeTicket || !this.creds) this.creds = await this.deps.credentials();
            if (gen !== this.generation || this.stopped) return;
            const auth = this.resumeTicket ? { resume_ticket: this.resumeTicket } : { openid_token: this.creds.token };
            const transport = await this.deps.connect(this.creds, {
                control: (msg) => gen === this.generation && this.onControl(msg),
                frame: (frame) => gen === this.generation && this.onFrame(frame),
                closed: (reason) => gen === this.generation && this.onClosed(reason),
            });
            if (gen !== this.generation || this.stopped) {
                transport.close();
                return;
            }
            this.transport = transport;
            transport.send({
                t: "hello",
                v: PROTOCOL_VERSION,
                auth,
                device_id: this.deps.deviceId,
                platform: this.deps.platform,
                app: this.deps.app,
            });
        } catch (err) {
            if (gen !== this.generation) return;
            this.deps.log?.("connect failed", err);
            this.retry(String((err as Error)?.message ?? err));
        }
    }

    private onClosed(reason: string): void {
        this.transport = undefined;
        if (this.stopped) return;
        this.retry(reason);
    }

    /** Connects again after a pause that grows to 30 s; a resume ticket is tried first. */
    private retry(reason: string): void {
        this.generation++;
        this.transport?.close();
        this.transport = undefined;
        this.stopPing?.();
        this.stopPing = undefined;
        this.endTalk("revoked", "lost");
        this.status = "reconnecting";
        this.error = reason;
        this.changed();
        const wait = this.retryMs;
        this.retryMs = Math.min(this.retryMs * 2, 30000);
        this.retryTimer = this.deps.clock.setTimeout(() => {
            this.retryTimer = undefined;
            if (!this.stopped) void this.connect();
        }, wait);
    }

    private trySend(msg: ClientMessage): boolean {
        if (!this.transport || this.status !== "connected") {
            if (msg.t !== "bye") return false;
        }
        try {
            this.transport?.send(msg);
            return true;
        } catch (err) {
            this.deps.log?.("send failed", err);
            return false;
        }
    }

    // ---- control from the server ----

    private onControl(msg: ServerMessage): void {
        switch (msg.t) {
            case "welcome":
                this.status = "connected";
                this.error = undefined;
                this.retryMs = 1000;
                this.user = msg.user;
                this.resumeTicket = msg.resume?.ticket || undefined;
                this.limits = { ...DEFAULT_LIMITS, ...stripZero(msg.limits ?? {}) };
                this.rooms.clear();
                for (const r of msg.rooms ?? []) this.rooms.set(r.room, r);
                this.selected = [...this.rooms.values()].find((r) => r.selected)?.room;
                this.stopPing?.();
                this.stopPing = this.repeat(PING_MS, () => this.trySend({ t: "ping", n: ++this.pingN }));
                // A new session knows no targets: register them again.
                for (const [id, rooms] of this.targets) this.trySend({ t: "target_set", id, rooms });
                break;
            case "room":
                this.rooms.set(msg.room, msg);
                if (msg.selected) this.selected = msg.room;
                else if (this.selected === msg.room) this.selected = undefined;
                break;
            case "room_gone":
                this.rooms.delete(msg.room);
                this.presence.delete(msg.room);
                if (this.selected === msg.room) this.selected = undefined;
                if (this.talking?.room === msg.room) this.endTalk("revoked", "room_gone");
                break;
            case "presence":
                this.presence.set(msg.room, { live: msg.live ?? [], onAir: msg.on_air ?? [] });
                break;
            case "tx_start":
                this.txStart(msg);
                break;
            case "tx_end": {
                const rec = msg.tx ? this.txs.get(msg.tx) : undefined;
                if (rec) {
                    rec.ended = true;
                    if (this.playing === rec.info.tx) this.feed(rec);
                }
                break;
            }
            case "floor": {
                const t = this.talking;
                if (!t || msg.press !== t.press) break;
                const mine = msg.results.find((r) => r.room === t.room) ?? msg.results[0];
                if (mine.result === "granted") {
                    t.state = "granted";
                    this.deps.cue?.("granted");
                    for (const f of t.held) this.transport?.sendFrame(f);
                    t.held = [];
                } else {
                    t.state = mine.result;
                    t.reason = mine.reason;
                    t.by = mine.by;
                    t.held = [];
                    this.deps.cue?.(mine.result);
                }
                break;
            }
            case "revoked":
                if (this.talking && msg.press === this.talking.press) {
                    this.talking.state = "revoked";
                    this.talking.reason = msg.reason;
                    this.talking.by = msg.by;
                    this.deps.cue?.("revoked");
                }
                break;
            case "warn":
                if (this.talking && msg.press === this.talking.press) {
                    this.talking.remainingS = msg.remaining_s;
                    this.deps.cue?.("warn");
                }
                break;
            case "notice":
                this.notice = {
                    kind: msg.kind,
                    room: msg.room,
                    until: msg.until,
                    by: msg.by,
                    selfLift: !!msg.self_lift,
                };
                break;
            case "error":
                this.deps.log?.(`server error ${msg.code}`);
                if (msg.fatal) this.fatal(msg.code);
                else if (msg.code === "gone") this.dropGone();
                break;
            default:
                return; // outcome, conversation, target_result, pong: nothing to show yet
        }
        this.changed();
    }

    private fatal(code: string): void {
        // A ticket that no longer works, another node, or Synapse busy: a new OpenID token.
        if (["auth_failed", "auth_expired", "moved", "shutdown"].includes(code)) {
            this.resumeTicket = undefined;
            this.creds = undefined;
            this.retry(code);
            return;
        }
        // version, not_enabled, bad_frame: trying again would fail the same way.
        this.generation++;
        this.stopPing?.();
        this.stopPing = undefined;
        this.transport?.close();
        this.transport = undefined;
        this.status = "failed";
        this.error = code;
    }

    // ---- hearing ----

    private txStart(info: TxStart): void {
        if (this.txs.has(info.tx) && !info.replay) return;
        this.txs.set(info.tx, {
            info,
            frames: [],
            seen: new Set(),
            cursor: 0,
            ended: false,
            arrived: this.deps.clock.now(),
            state: "pending",
            deferred: !!info.replay,
        });
        // A transmission from the queue (after a reconnect): ask for its frames.
        if (info.replay) this.trySend({ t: "replay", tx: info.tx, from_seq: 0 });
        // Frames that overtook this tx_start: datagrams and the control stream are separate.
        const early = this.early.get(info.tx);
        this.early.delete(info.tx);
        if (early && this.deps.clock.now() - early.at <= EARLY_MS) {
            for (const f of early.frames) this.onFrame(f);
        }
        this.pump();
    }

    private onFrame(frame: Down): void {
        const rec = this.txs.get(frame.tx);
        if (!rec) {
            // SPEC §4.2: not played before its tx_start, which may still be on its way.
            const held = this.early.get(frame.tx) ?? { at: this.deps.clock.now(), frames: [] };
            if (held.frames.length < 50) held.frames.push(frame);
            this.early.set(frame.tx, held);
            return;
        }
        if (rec.seen.has(frame.seq)) return; // a replayed frame that also came live
        rec.seen.add(frame.seq);
        rec.frames.push(frame);
        if (frame.flags & FLAG_END) rec.ended = true;
        if (this.playing === frame.tx) this.feed(rec);
        else this.pump();
    }

    /** Gives the player what it has not had yet, and finishes a transmission that is over. */
    private feed(rec: TxRecord): void {
        while (rec.cursor < rec.frames.length) {
            const f = rec.frames[rec.cursor++];
            if (f.payload.length) this.deps.player.frame(rec.info.tx, f.seq, f.payload);
        }
        if (rec.ended) {
            this.deps.player.end(rec.info.tx);
            rec.state = "done";
            rec.doneAt = this.deps.clock.now();
            this.playing = undefined;
            this.changed();
            this.pump();
        }
    }

    private receipt(rec: TxRecord, outcome: ReceiptOutcome): void {
        if (rec.receipt) return;
        rec.receipt = outcome;
        this.trySend({ t: "receipt", id: rec.info.id, outcome });
    }

    /** Chooses what plays: nothing while talking; else the best waiting transmission. */
    private pump(): void {
        const now = this.deps.clock.now();
        let changed = false;
        for (const [tx, held] of this.early) if (now - held.at > EARLY_MS) this.early.delete(tx);
        if (this.talking && this.playing !== undefined) {
            // SPEC §8: no other audio while the user transmits. It waits, and goes on later.
            const rec = this.txs.get(this.playing)!;
            this.deps.player.stop(rec.info.tx);
            rec.state = "pending";
            rec.deferred = true;
            this.playing = undefined;
            changed = true;
        }
        for (const [tx, rec] of this.txs) {
            if (rec.state === "done") {
                if (now - (rec.doneAt ?? now) > KEEP_DONE_MS) this.txs.delete(tx);
                continue;
            }
            if (rec.state === "pending" && now - rec.arrived > this.limits.max_defer_s * 1000) {
                this.receipt(rec, this.talking ? "skipped_busy" : "skipped_stale");
                rec.state = "done";
                rec.doneAt = now;
                changed = true;
            }
        }
        if (!this.talking && this.playing === undefined) {
            const next = [...this.txs.values()]
                .filter((r) => r.state === "pending" && (r.frames.length > 0 || r.ended))
                .sort(
                    (a, b) =>
                        rank(b, this.selected) - rank(a, this.selected) ||
                        a.arrived - b.arrived ||
                        a.info.tx - b.info.tx,
                )[0];
            if (next) {
                this.playing = next.info.tx;
                next.state = "playing";
                this.receipt(next, next.deferred ? "delayed" : "live");
                // After a stop (the user talked), it goes on from where it stopped.
                this.deps.player.start(next.info.tx, next.info);
                changed = true;
                this.feed(next);
            }
        }
        if (changed) this.changed();
    }

    private dropGone(): void {
        for (const rec of this.txs.values()) {
            if (rec.info.replay && rec.frames.length === 0 && rec.state === "pending") {
                rec.state = "done";
                rec.doneAt = this.deps.clock.now();
            }
        }
    }

    // ---- talking ----

    /** Makes room the selected room (target 0). Talking waits for the server's answer (SPEC §5.1). */
    public select(room: string): void {
        if (this.selected === room) return;
        this.trySend({ t: "select", room });
    }

    /**
     * Registers voice target id (1–30) for rooms, so that a key can talk straight into them without
     * changing the selection (ptt-desktop-hotkeys.md §5). An empty list removes it.
     */
    public setTarget(id: number, rooms: string[]): void {
        if (id < 1 || id > 30) return;
        if (rooms.length === 0) {
            if (this.targets.delete(id)) this.trySend({ t: "target_clear", id });
            return;
        }
        this.targets.set(id, [...rooms]);
        this.trySend({ t: "target_set", id, rooms });
    }

    /** The rooms of a target: 0 is the selected room. */
    private roomsOf(target: number): string[] {
        if (target === TARGET_SELECTED) return this.selected ? [this.selected] : [];
        return this.targets.get(target) ?? [];
    }

    /** Whether talk can start now to target (0: the selected room). */
    public canTalk(target = TARGET_SELECTED): boolean {
        const rooms = this.roomsOf(target).map((id) => this.rooms.get(id));
        return (
            this.status === "connected" && rooms.length > 0 && rooms.every((r) => !!r && !!r.can_talk) && !this.talking
        );
    }

    /** Starts a press to target (0: the selected room). Audio then goes through audio(). */
    public pressTalk(target = TARGET_SELECTED): boolean {
        if (!this.canTalk(target)) return false;
        const room = this.rooms.get(this.roomsOf(target)[0])!;
        this.press = this.press >= 0xffffffff ? 1 : this.press + 1;
        this.talking = {
            room: room.room,
            press: this.press,
            state: "requesting",
            seq: 0,
            strict: !!room.strict_grant,
            held: [],
            target,
        };
        this.pump();
        this.changed();
        return true;
    }

    /** One Opus packet of the press (20 ms). voice: the VAD says it holds speech. */
    public audio(packet: Uint8Array, voice: boolean): void {
        const t = this.talking;
        if (!t || t.state === "busy" || t.state === "refused" || t.state === "revoked") return;
        const flags = (t.seq === 0 ? FLAG_START : 0) | (voice ? FLAG_VOICE : 0);
        const frame = encodeUp({ target: t.target, press: t.press, seq: t.seq++, flags, payload: packet });
        // strict_grant: nothing goes out before the grant (SPEC §6.3), except the first frame, which asks.
        if (t.strict && t.state !== "granted" && t.seq > 1) {
            t.held.push(frame);
            return;
        }
        this.transport?.sendFrame(frame);
    }

    /** Ends the press (the user let go, or the VAD closed it). */
    public releaseTalk(vadClosed = false): void {
        const t = this.talking;
        if (!t) return;
        if (t.seq > 0 && (t.state === "granted" || t.state === "requesting")) {
            const flags = FLAG_END | (vadClosed ? FLAG_VAD_CLOSED : 0);
            this.transport?.sendFrame(
                encodeUp({ target: t.target, press: t.press, seq: t.seq, flags, payload: new Uint8Array() }),
            );
        }
        this.talking = undefined;
        this.changed();
        this.pump();
    }

    /** The press may not go on (busy, refused, revoked): the UI stops the microphone. */
    public talkStopped(): boolean {
        const s = this.talking?.state;
        return s === "busy" || s === "refused" || s === "revoked";
    }

    /** The VAD cap of this session (SPEC §6.6). */
    public vadMaxS(): number {
        return this.limits.vad_max_s;
    }

    private endTalk(state: Talking["state"], reason: string): void {
        if (!this.talking) return;
        this.talking.state = state;
        this.talking.reason = reason;
        this.talking = undefined;
    }

    // ---- rights and participation (the Matrix state events are the caller's: matrix/) ----

    public participation(room: string, state: Participation): void {
        this.trySend({ t: "participation", room, state });
    }

    public moderate(room: string, action: "cut" | "squelch" | "evict" | "lift", user: string, until?: number): void {
        this.trySend({ t: "moderate", room, action, user, until });
    }

    public liftAutoSquelch(room: string): void {
        this.trySend({ t: "lift_auto_squelch", room });
    }

    public clearNotice(): void {
        this.notice = undefined;
        this.changed();
    }
}

function rank(rec: TxRecord, selected?: string): number {
    return (rec.info.room === selected ? 2 : 0) + (rec.info.rx === "high" ? 1 : 0);
}

function stripZero(l: Limits): Limits {
    return Object.fromEntries(Object.entries(l).filter(([, v]) => typeof v === "number" && v > 0));
}
