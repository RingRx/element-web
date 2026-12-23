/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * PTT in Matrix (SPEC §9): the room settings com.ringrx.ptt, each member's participation
 * com.ringrx.ptt.member, squelches com.ringrx.ptt.squelch, and the recordings. matrix-js-sdk only.
 *
 * The durable state is here; the session's control messages only make it take effect at once
 * (SPEC §5.1: participation and moderate lapse after 60 s without the state event).
 */

import { EventType, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import type { FloorMode, Participation } from "../protocol/control";

export const PTT_EVENT = "com.ringrx.ptt";
export const MEMBER_EVENT = "com.ringrx.ptt.member";
export const SQUELCH_EVENT = "com.ringrx.ptt.squelch";
export const TRANSMISSION_KEY = "com.ringrx.ptt.transmission";

/** The room settings (SPEC §9.1), with the defaults filled in. */
export interface PttSettings {
    enabled: boolean;
    floor: FloorMode;
    strict_grant: boolean;
    talk_power: number;
    priority_power: number;
    moderate_power: number;
    max_talk_s: number;
    rx_priority: "high" | "normal";
    participation_default: Participation;
    participation_required_on_duty: boolean;
    wake: "all" | "on_duty" | "none";
    hold_s: number;
    allow_vad_close: boolean;
}

export const DEFAULT_SETTINGS: PttSettings = {
    enabled: false,
    floor: "single",
    strict_grant: false,
    talk_power: 0,
    priority_power: 50,
    moderate_power: 50,
    max_talk_s: 60,
    rx_priority: "normal",
    participation_default: "out",
    participation_required_on_duty: false,
    wake: "all",
    hold_s: 12,
    allow_vad_close: true,
};

const PARTICIPATION: Participation[] = ["out", "in_quiet", "in_alert"];

function oneOf<T extends string>(v: unknown, allowed: readonly T[], dflt: T): T {
    return allowed.includes(v as T) ? (v as T) : dflt;
}
function int(v: unknown, dflt: number, min: number, max: number): number {
    return typeof v === "number" && Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : dflt;
}

/** The settings as the server reads them (defaults and clamps, as the service's state package). */
export function readSettings(content: Record<string, unknown> | undefined): PttSettings {
    const c = content ?? {};
    return {
        enabled: c.enabled === true,
        floor: oneOf(c.floor, ["open", "single", "priority"] as const, DEFAULT_SETTINGS.floor),
        strict_grant: c.strict_grant === true,
        talk_power: int(c.talk_power, 0, -1000, 1000),
        priority_power: int(c.priority_power, 50, -1000, 1000),
        moderate_power: int(c.moderate_power, 50, -1000, 1000),
        max_talk_s: int(c.max_talk_s, 60, 10, 300),
        rx_priority: oneOf(c.rx_priority, ["high", "normal"] as const, "normal"),
        participation_default: oneOf(c.participation_default, PARTICIPATION, "out"),
        participation_required_on_duty: c.participation_required_on_duty === true,
        wake: oneOf(c.wake, ["all", "on_duty", "none"] as const, "all"),
        hold_s: int(c.hold_s, 12, 0, 60),
        allow_vad_close: c.allow_vad_close !== false,
    };
}

/** The room's settings, or null when PTT is off in it. */
export function pttSettings(room: Room | null | undefined): PttSettings | null {
    const ev = room?.currentState.getStateEvents(PTT_EVENT, "");
    if (!ev) return null;
    const s = readSettings(ev.getContent());
    return s.enabled ? s : null;
}

/** Whether the user may change the room's PTT settings (and turn it on). */
export function mayConfigure(room: Room, client: MatrixClient): boolean {
    const me = client.getSafeUserId();
    return (
        room.currentState.maySendStateEvent(PTT_EVENT, me) &&
        room.currentState.maySendStateEvent(EventType.RoomPowerLevels, me)
    );
}

/** Whether the user may squelch others in the room. */
export function mayModerate(room: Room, client: MatrixClient): boolean {
    return room.currentState.maySendStateEvent(SQUELCH_EVENT, client.getSafeUserId());
}

/** The account that posts recordings and writes automatic squelches: @ringrx, the archive agent. */
export function agentId(client: MatrixClient): string {
    return `@ringrx:${client.getDomain()}`;
}

/** Service accounts are not people: not in the roster. */
export function isPerson(userId: string): boolean {
    const local = userId.slice(1).split(":")[0];
    return !local.startsWith("_") && local !== "ringrx" && !local.startsWith("ringrx-");
}

/**
 * A member's participation as the room shows it (SPEC §9.2): their own event if it is newer than
 * their latest join, else the room's default. (The server adds eviction and duty.)
 */
export function participationOf(room: Room, userId: string, settings: PttSettings): Participation {
    const member = room.currentState.getStateEvents(EventType.RoomMember, userId);
    const own = room.currentState.getStateEvents(MEMBER_EVENT, userId);
    if (own && own.getSender() === userId && (!member || own.getTs() >= member.getTs())) {
        const state = own.getContent().state;
        if (PARTICIPATION.includes(state)) return state;
    }
    return settings.participation_default;
}

export interface Squelch {
    user: string;
    mode: "talk" | "all";
    until: number | null;
    auto: boolean;
    by: string;
    reason?: string;
}

/** The squelch in force on a member, if any. */
export function squelchOf(room: Room, userId: string, now = Date.now()): Squelch | null {
    const ev = room.currentState.getStateEvents(SQUELCH_EVENT, `squelch:${userId}`);
    if (!ev) return null;
    const c = ev.getContent();
    if (c.mode !== "talk" && c.mode !== "all") return null;
    const until = typeof c.until === "number" ? c.until : null;
    if (until !== null && until <= now) return null;
    return { user: userId, mode: c.mode, until, auto: c.auto === true, by: ev.getSender() ?? "", reason: c.reason };
}

export interface RosterEntry {
    userId: string;
    participation: Participation;
    squelch: Squelch | null;
}

/** The joined people of a PTT room, with their participation (SPEC §3.7: public to the room). */
export function roster(room: Room, settings: PttSettings): RosterEntry[] {
    return room
        .getJoinedMembers()
        .filter((m) => isPerson(m.userId))
        .map((m) => ({
            userId: m.userId,
            participation: participationOf(room, m.userId, settings),
            squelch: squelchOf(room, m.userId),
        }));
}

export async function setParticipation(client: MatrixClient, roomId: string, state: Participation): Promise<void> {
    await client.sendStateEvent(roomId, MEMBER_EVENT as never, { state } as never, client.getSafeUserId());
}

/** Squelch (talk), evict (all) or lift (none) a member (SPEC §9.3). until: Unix ms, or null for until lifted. */
export async function setSquelch(
    client: MatrixClient,
    roomId: string,
    user: string,
    mode: "talk" | "all" | "none",
    until: number | null,
    reason?: string,
): Promise<void> {
    const content: Record<string, unknown> = { user, mode, until };
    if (reason) content.reason = reason;
    await client.sendStateEvent(roomId, SQUELCH_EVENT as never, content as never, `squelch:${user}`);
}

/** The settings to write. The keys that this client does not know (stuck_mic, or newer ones) stay. */
function withPatch(current: Record<string, unknown>, patch: Partial<PttSettings>): PttSettings {
    return { ...current, ...readSettings(current), ...patch };
}

/**
 * Turns PTT on: first the power levels (members set their own participation; moderators squelch;
 * the agent may write automatic squelches), then the settings.
 */
export async function enablePtt(client: MatrixClient, room: Room, patch: Partial<PttSettings> = {}): Promise<void> {
    const current = room.currentState.getStateEvents(PTT_EVENT, "")?.getContent() ?? {};
    const settings = withPatch(current, { ...patch, enabled: true });
    const pl = room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {};
    const events: Record<string, number> = { ...pl.events };
    const users: Record<string, number> = { ...pl.users };
    const stateDefault = typeof pl.state_default === "number" ? pl.state_default : 50;
    events[PTT_EVENT] ??= stateDefault;
    events[MEMBER_EVENT] = 0;
    events[SQUELCH_EVENT] = settings.moderate_power;
    const agent = agentId(client);
    const usersDefault = typeof pl.users_default === "number" ? pl.users_default : 0;
    if ((users[agent] ?? usersDefault) < settings.moderate_power) users[agent] = settings.moderate_power;
    await client.sendStateEvent(room.roomId, EventType.RoomPowerLevels, { ...pl, events, users }, "");
    await client.sendStateEvent(room.roomId, PTT_EVENT as never, settings as never, "");
}

export async function updateSettings(client: MatrixClient, room: Room, patch: Partial<PttSettings>): Promise<void> {
    const current = room.currentState.getStateEvents(PTT_EVENT, "")?.getContent() ?? {};
    await client.sendStateEvent(room.roomId, PTT_EVENT as never, withPatch(current, patch) as never, "");
}

export async function disablePtt(client: MatrixClient, room: Room): Promise<void> {
    await updateSettings(client, room, { enabled: false });
}

/** What a recording says about its transmission (SPEC §9.4). */
export interface Transmission {
    id: string;
    speaker: string;
    startedAt: number;
    endedAt: number;
    endReason: string;
    cutBy?: string;
    outcome?: { in: number; heard: number; delayed: number; woken: number; missed: number };
    missed: string[];
}

export function transmissionOf(event: MatrixEvent): Transmission | null {
    const t = event.getContent()[TRANSMISSION_KEY];
    if (!t || typeof t !== "object" || typeof t.id !== "string" || typeof t.speaker !== "string") return null;
    const num = (v: unknown): number => (typeof v === "number" ? v : 0);
    return {
        id: t.id,
        speaker: t.speaker,
        startedAt: num(t.started_at),
        endedAt: num(t.ended_at),
        endReason: typeof t.end_reason === "string" ? t.end_reason : "end",
        cutBy: typeof t.cut_by === "string" ? t.cut_by : undefined,
        outcome:
            t.outcome && typeof t.outcome === "object"
                ? {
                      in: num(t.outcome.in),
                      heard: num(t.outcome.heard),
                      delayed: num(t.outcome.delayed),
                      woken: num(t.outcome.woken),
                      missed: num(t.outcome.missed),
                  }
                : undefined,
        missed: Array.isArray(t.missed) ? t.missed.filter((x: unknown) => typeof x === "string") : [],
    };
}
