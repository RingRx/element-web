/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Control messages (SPEC §5): JSON objects with a type member "t". No imports.
 *
 * decodeControl keeps only the members it knows (SPEC §5: unknown members are ignored), checks their
 * types and the closed enumerations, and refuses a type that does not belong to the direction. The
 * rules follow the Go reference (pttproto/control.go, validate).
 */

export const PROTOCOL_VERSION = "1.0";

export type Participation = "out" | "in_quiet" | "in_alert";
export type Rx = "high" | "normal";
export type FloorMode = "open" | "single" | "priority";
export type ReceiptOutcome = "live" | "delayed" | "woken" | "skipped_busy" | "skipped_stale";
export type TxEndReason = "end" | "vad_closed" | "preempted" | "cut_timer" | "cut_moderator" | "stuck_mic" | "lost";
export type RevokedReason = "preempted" | "cut_timer" | "cut_moderator" | "stuck_mic" | "squelched" | "evicted";
export type Route = "room" | "target" | "whisper" | "shout" | "loopback";

// ---- client → server (SPEC §5.1) ----

export interface Hello {
    t: "hello";
    v: string;
    auth: { openid_token?: string; resume_ticket?: string };
    device_id: string;
    platform: "web" | "desktop" | "ios" | "android";
    app?: string;
    caps?: Record<string, boolean>;
}
export interface Select {
    t: "select";
    room: string;
}
export interface Duty {
    t: "duty";
    on?: boolean;
    push?: { kind: "apns-ptt" | "fcm" | "local"; token: string; topic?: string };
}
export interface TargetSet {
    t: "target_set";
    id: number;
    rooms?: string[];
    users?: string[];
    shout?: boolean;
}
export interface TargetClear {
    t: "target_clear";
    id: number;
}
export interface ParticipationMsg {
    t: "participation";
    room: string;
    state: Participation;
}
export interface Moderate {
    t: "moderate";
    room: string;
    action: "cut" | "squelch" | "evict" | "lift";
    user: string;
    until?: number;
    reason?: string;
}
export interface LiftAutoSquelch {
    t: "lift_auto_squelch";
    room: string;
}
export interface Replay {
    t: "replay";
    tx: number;
    from_seq?: number;
}
export interface Receipt {
    t: "receipt";
    id: string;
    outcome: ReceiptOutcome;
}
export interface Suspending {
    t: "suspending";
}
export interface Ping {
    t: "ping";
    n?: number;
}
export interface Bye {
    t: "bye";
}

export type ClientMessage =
    | Hello
    | Select
    | Duty
    | TargetSet
    | TargetClear
    | ParticipationMsg
    | Moderate
    | LiftAutoSquelch
    | Replay
    | Receipt
    | Suspending
    | Ping
    | Bye;

// ---- server → client (SPEC §5.2) ----

export interface Limits {
    max_targets?: number;
    freshness_s?: number;
    max_defer_s?: number;
    vad_max_s?: number;
    idle_s?: number;
    max_frame?: number;
}
export interface SquelchState {
    mode: "talk" | "all";
    until?: number | null;
    auto?: boolean;
}
export interface RoomInfo {
    t?: "room";
    room: string;
    name_ref?: string;
    floor: FloorMode;
    strict_grant?: boolean;
    rx: Rx;
    max_talk_s?: number;
    hold_s?: number;
    allow_vad_close?: boolean;
    participation: Participation;
    required_on_duty?: boolean;
    squelch?: SquelchState | null;
    can_talk?: boolean;
    can_moderate?: boolean;
    selected?: boolean;
}
export interface Welcome {
    t: "welcome";
    v?: string;
    session?: string;
    user?: string;
    resume?: { ticket?: string; expires_at?: number };
    ref_key?: string;
    now?: number;
    limits?: Limits;
    rooms?: RoomInfo[];
}
export interface RoomMsg extends RoomInfo {
    t: "room";
}
export interface RoomGone {
    t: "room_gone";
    room: string;
}
export interface Presence {
    t: "presence";
    room: string;
    live?: string[];
    on_air?: string[];
}
export interface TxStart {
    t: "tx_start";
    tx: number;
    id: string;
    room: string;
    speaker: string;
    route: Route;
    rx: Rx;
    selected?: boolean;
    replay?: boolean;
    started_at?: number;
    emergency?: boolean;
}
export interface TxEnd {
    t: "tx_end";
    tx?: number;
    reason: TxEndReason;
}
export interface FloorResult {
    room: string;
    result: "granted" | "busy" | "refused";
    reason?: string;
    by?: string;
}
export interface Floor {
    t: "floor";
    press?: number;
    results: FloorResult[];
}
export interface Revoked {
    t: "revoked";
    press?: number;
    room: string;
    reason: RevokedReason;
    by?: string;
}
export interface Warn {
    t: "warn";
    press?: number;
    kind: "talk_time";
    remaining_s?: number;
}
export interface TargetResult {
    t: "target_result";
    id?: number;
    ok?: boolean;
    refused?: { room?: string; user?: string; reason?: string }[];
}
export interface Outcome {
    t: "outcome";
    id?: string;
    room?: string;
    in?: number;
    heard?: number;
    delayed?: number;
    woken?: number;
    missed?: number;
}
export interface Conversation {
    t: "conversation";
    room?: string;
    active?: boolean;
    hold_until?: number;
}
export interface Notice {
    t: "notice";
    kind: "auto_squelch" | "squelched" | "evicted" | "lifted";
    room: string;
    until?: number;
    by?: string;
    self_lift?: boolean;
}
export interface ErrorMsg {
    t: "error";
    code: string;
    fatal?: boolean;
    msg?: string;
}
export interface Pong {
    t: "pong";
    n?: number;
}

export type ServerMessage =
    | Welcome
    | RoomMsg
    | RoomGone
    | Presence
    | TxStart
    | TxEnd
    | Floor
    | Revoked
    | Warn
    | TargetResult
    | Outcome
    | Conversation
    | Notice
    | ErrorMsg
    | Pong;

export type Direction = "c2s" | "s2c";

export class ControlError extends Error {}

// ---- schemas: the known members of each type and their kinds ----

type Kind = "s" | "n" | "b" | "s[]" | "b{}" | { o: Schema } | { a: Schema } | { nullable: { o: Schema } };
type Schema = Record<string, Kind>;

const auth: Schema = { openid_token: "s", resume_ticket: "s" };
const push: Schema = { kind: "s", token: "s", topic: "s" };
const limits: Schema = {
    max_targets: "n",
    freshness_s: "n",
    max_defer_s: "n",
    vad_max_s: "n",
    idle_s: "n",
    max_frame: "n",
};
const squelch: Schema = { mode: "s", until: "n", auto: "b" };
const room: Schema = {
    t: "s",
    room: "s",
    name_ref: "s",
    floor: "s",
    strict_grant: "b",
    rx: "s",
    max_talk_s: "n",
    hold_s: "n",
    allow_vad_close: "b",
    participation: "s",
    required_on_duty: "b",
    squelch: { nullable: { o: squelch } },
    can_talk: "b",
    can_moderate: "b",
    selected: "b",
};

const C2S: Record<string, Schema> = {
    hello: { v: "s", auth: { o: auth }, device_id: "s", platform: "s", app: "s", caps: "b{}" },
    select: { room: "s" },
    duty: { on: "b", push: { o: push } },
    target_set: { id: "n", rooms: "s[]", users: "s[]", shout: "b" },
    target_clear: { id: "n" },
    participation: { room: "s", state: "s" },
    moderate: { room: "s", action: "s", user: "s", until: "n", reason: "s" },
    lift_auto_squelch: { room: "s" },
    replay: { tx: "n", from_seq: "n" },
    receipt: { id: "s", outcome: "s" },
    suspending: {},
    ping: { n: "n" },
    bye: {},
};

const S2C: Record<string, Schema> = {
    welcome: {
        v: "s",
        session: "s",
        user: "s",
        resume: { o: { ticket: "s", expires_at: "n" } },
        ref_key: "s",
        now: "n",
        limits: { o: limits },
        rooms: { a: room },
    },
    room,
    room_gone: { room: "s" },
    presence: { room: "s", live: "s[]", on_air: "s[]" },
    tx_start: {
        tx: "n",
        id: "s",
        room: "s",
        speaker: "s",
        route: "s",
        rx: "s",
        selected: "b",
        replay: "b",
        started_at: "n",
        emergency: "b",
    },
    tx_end: { tx: "n", reason: "s" },
    floor: { press: "n", results: { a: { room: "s", result: "s", reason: "s", by: "s" } } },
    revoked: { press: "n", room: "s", reason: "s", by: "s" },
    warn: { press: "n", kind: "s", remaining_s: "n" },
    target_result: { id: "n", ok: "b", refused: { a: { room: "s", user: "s", reason: "s" } } },
    outcome: { id: "s", room: "s", in: "n", heard: "n", delayed: "n", woken: "n", missed: "n" },
    conversation: { room: "s", active: "b", hold_until: "n" },
    notice: { kind: "s", room: "s", until: "n", by: "s", self_lift: "b" },
    error: { code: "s", fatal: "b", msg: "s" },
    pong: { n: "n" },
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function pick(value: unknown, schema: Schema, path: string): Record<string, unknown> {
    if (!isObject(value)) throw new ControlError(`${path} is not an object`);
    const out: Record<string, unknown> = {};
    for (const [name, kind] of Object.entries(schema)) {
        const v = value[name];
        if (v === undefined) continue;
        out[name] = check(v, kind, `${path}.${name}`);
    }
    return out;
}

function check(v: unknown, kind: Kind, path: string): unknown {
    switch (kind) {
        case "s":
            if (typeof v !== "string") throw new ControlError(`${path} is not a string`);
            return v;
        case "n":
            if (v === null) return undefined; // null counts as absent (SPEC §11)
            if (typeof v !== "number" || !Number.isFinite(v)) throw new ControlError(`${path} is not a number`);
            return v;
        case "b":
            if (typeof v !== "boolean") throw new ControlError(`${path} is not a boolean`);
            return v;
        case "s[]":
            if (v === null) return undefined;
            if (!Array.isArray(v) || v.some((x) => typeof x !== "string"))
                throw new ControlError(`${path} is not a list of strings`);
            return [...v];
        case "b{}":
            if (!isObject(v) || Object.values(v).some((x) => typeof x !== "boolean"))
                throw new ControlError(`${path} is not a map of booleans`);
            return { ...v };
    }
    if ("o" in kind) return pick(v, kind.o, path);
    if ("nullable" in kind) return v === null ? null : pick(v, kind.nullable.o, path);
    if (v === null) return undefined;
    if (!Array.isArray(v)) throw new ControlError(`${path} is not a list`);
    return v.map((x, i) => pick(x, kind.a, `${path}[${i}]`));
}

// ---- rules (SPEC §5: required members and closed enumerations) ----

const PARTICIPATION = ["out", "in_quiet", "in_alert"];
const RX = ["high", "normal"];

function oneOf(field: string, v: unknown, ...allowed: string[]): void {
    if (typeof v !== "string" || !allowed.includes(v)) throw new ControlError(`invalid ${field}=${JSON.stringify(v)}`);
}
function need(field: string, v: unknown): void {
    if (typeof v !== "string" || v === "") throw new ControlError(`${field} is required`);
}
function targetId(v: unknown): void {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 30) throw new ControlError(`target id ${v}`);
}

function validateRoom(m: Record<string, unknown>): void {
    need("room", m.room);
    oneOf("floor", m.floor, "open", "single", "priority");
    oneOf("rx", m.rx, ...RX);
    oneOf("participation", m.participation, ...PARTICIPATION);
    if (isObject(m.squelch)) oneOf("squelch.mode", m.squelch.mode, "talk", "all");
}

const RULES: Record<string, (m: Record<string, unknown>) => void> = {
    hello: (m) => {
        need("v", m.v);
        need("device_id", m.device_id);
        oneOf("platform", m.platform, "web", "desktop", "ios", "android");
        const a = (m.auth ?? {}) as Record<string, unknown>;
        if (!a.openid_token === !a.resume_ticket)
            throw new ControlError("auth needs exactly one of openid_token, resume_ticket");
    },
    select: (m) => need("room", m.room),
    duty: (m) => {
        if (isObject(m.push)) {
            oneOf("push.kind", m.push.kind, "apns-ptt", "fcm", "local");
            need("push.token", m.push.token);
        }
    },
    target_set: (m) => {
        targetId(m.id);
        if (((m.rooms as string[]) ?? []).length + ((m.users as string[]) ?? []).length === 0) {
            throw new ControlError("target_set with no rooms or users");
        }
    },
    target_clear: (m) => targetId(m.id),
    participation: (m) => {
        need("room", m.room);
        oneOf("state", m.state, ...PARTICIPATION);
    },
    moderate: (m) => {
        need("room", m.room);
        need("user", m.user);
        oneOf("action", m.action, "cut", "squelch", "evict", "lift");
    },
    lift_auto_squelch: (m) => need("room", m.room),
    receipt: (m) => {
        need("id", m.id);
        oneOf("outcome", m.outcome, "live", "delayed", "woken", "skipped_busy", "skipped_stale");
    },
    welcome: (m) => ((m.rooms as Record<string, unknown>[]) ?? []).forEach(validateRoom),
    room: validateRoom,
    room_gone: (m) => need("room", m.room),
    presence: (m) => need("room", m.room),
    tx_start: (m) => {
        if (!m.tx) throw new ControlError("tx must be >= 1");
        need("id", m.id);
        need("room", m.room);
        need("speaker", m.speaker);
        oneOf("route", m.route, "room", "target", "whisper", "shout", "loopback");
        oneOf("rx", m.rx, ...RX);
    },
    tx_end: (m) =>
        oneOf("reason", m.reason, "end", "vad_closed", "preempted", "cut_timer", "cut_moderator", "stuck_mic", "lost"),
    floor: (m) => {
        const results = (m.results as Record<string, unknown>[]) ?? [];
        if (!results.length) throw new ControlError("floor with no results");
        for (const r of results) {
            need("results.room", r.room);
            oneOf("results.result", r.result, "granted", "busy", "refused");
            if (r.result === "refused" && !r.reason) throw new ControlError("refused result needs a reason");
        }
    },
    revoked: (m) => {
        need("room", m.room);
        oneOf("reason", m.reason, "preempted", "cut_timer", "cut_moderator", "stuck_mic", "squelched", "evicted");
    },
    warn: (m) => oneOf("kind", m.kind, "talk_time"),
    notice: (m) => {
        need("room", m.room);
        oneOf("kind", m.kind, "auto_squelch", "squelched", "evicted", "lifted");
    },
    error: (m) => need("code", m.code),
};

/** Whether t is a type of the direction. */
export function knownType(t: string, dir: Direction): boolean {
    return Object.prototype.hasOwnProperty.call(dir === "c2s" ? C2S : S2C, t);
}

/**
 * Reads a control message travelling in dir. Throws ControlError for an unknown type (a client drops
 * it: SPEC §5), a type of the other direction, or a message that breaks a rule.
 */
export function decodeControl(raw: string | object, dir: "s2c"): ServerMessage;
export function decodeControl(raw: string | object, dir: "c2s"): ClientMessage;
export function decodeControl(raw: string | object, dir: Direction): ClientMessage | ServerMessage {
    let value: unknown;
    try {
        value = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
        throw new ControlError("not JSON");
    }
    if (!isObject(value) || typeof value.t !== "string" || value.t === "")
        throw new ControlError("control message without t");
    const t = value.t;
    if (!knownType(t, dir)) throw new ControlError(`unknown control message type ${JSON.stringify(t)}`);
    const schema = (dir === "c2s" ? C2S : S2C)[t];
    const msg = pick(value, schema, t);
    msg.t = t;
    RULES[t]?.(msg);
    return msg as unknown as ClientMessage | ServerMessage;
}

/** Writes a control message as JSON. Members that are undefined are left out. */
export function encodeControl(msg: ClientMessage | ServerMessage): string {
    return JSON.stringify(msg);
}
