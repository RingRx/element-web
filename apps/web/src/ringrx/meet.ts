/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Calls from chat are RingRx Meet meetings (matrix-rtc-calls.md).
 *
 * With "ringrx": {"meet": true} in config.json, the room header's call button asks the Engine
 * for a new one-time meeting, opens it, and posts a card in the room. The card has a Join
 * button that opens the same link. Element Call, Jitsi and legacy calls never start.
 *
 * Engine API (ENGINE_SPEC.md §I), on the server name, authenticated with the Matrix token:
 *   POST /synapse/meet/start       {title, guest?} → 201 {room_id, name, meeting_id, join_url, phone,
 *                                  expires_at, open_url, guest_url?} · 403 not_enabled · 429 rate_limited · 401
 * With guest (a text room, sms-bridge.md #17) the meeting is open to guests and locked: the guest
 * waits in the lobby until a host admits them. guest_url is the guest's signed link; the caller
 * gives it to the guest (onStarted), and it never goes in the card.
 *   POST /synapse/portal_handoff   {url} → 200 {url} · 422 not_portal_link · 401
 * join_url is the portal's /joinme/<room_id>, posted in the card. open_url, and the url
 * portal_handoff gives, are that link with a one-time portal sign-in in its fragment: opened,
 * never posted. The portal signs the user in with it (an ordinary portal session), and the meet
 * client, unchanged, takes them through preflight into the room as themselves; the caller is
 * its host. Without it (any failure) the plain link opens and the portal asks for a sign-in.
 * The room is unlocked and internal-only, so only users of the caller's account can join.
 *
 * The card is an m.room.message with msgtype com.ringrx.meet: its body is plain text with the
 * link, so other clients (Element X) show a working link.
 *
 * Hooks in upstream files:
 *   useRoomCall     with meetEnabled(), the call button calls startMeeting (one button), with the
 *                   space store for the meeting title (meetingTitle)
 *   MessageEvent    renders com.ringrx.meet with RingRxMeetBody
 */

import { EventType, Method, MatrixError, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";
import { logger as rootLogger } from "matrix-js-sdk/src/logger";

import SdkConfig from "../SdkConfig";
import DMRoomMap from "../utils/DMRoomMap";

const logger = rootLogger.getChild("ringrx-meet");

/** The parts of Element's space store the meeting title needs. */
export interface SpaceLookup {
    activeSpace: string;
    getParents(roomId: string): Room[];
}

/** The msgtype of a meeting card, and the content key that holds the meeting. */
export const MEET_MSGTYPE = "com.ringrx.meet";

/** What a card carries under MEET_MSGTYPE. */
export interface Meeting {
    room_id: string;
    name: string;
    meeting_id: string;
    join_url: string;
    phone: string[];
    expires_at: number;
}

/** What the Engine returns for a new meeting: the card's fields, the caller's own link, and the guest's. */
export interface StartedMeeting extends Meeting {
    open_url?: string | null;
    guest_url?: string | null;
}

/** A meeting other than an internal huddle. */
export interface MeetingOptions {
    /** Open to guests, locked: the guest waits in the lobby. */
    guest?: boolean;
    /** The title, in place of meetingTitle. */
    title?: string;
    /** After the card is posted: hands the guest their link. */
    onStarted?: (meeting: StartedMeeting) => Promise<void>;
}

/** Rooms with a start in progress: a second click waits for the first. */
const starting = new Set<string>();

/** Whether calls start RingRx Meet meetings (config.json "ringrx": {"meet": true}). */
export function meetEnabled(): boolean {
    const ringrx = (SdkConfig.get() as unknown as Record<string, unknown>)["ringrx"];
    return typeof ringrx === "object" && ringrx !== null && (ringrx as Record<string, unknown>)["meet"] === true;
}

/** Asks the Engine for a new one-time meeting owned by this user. */
function requestMeeting(client: MatrixClient, title: string, guest: boolean): Promise<StartedMeeting> {
    return client.http.authedRequest<StartedMeeting>(
        Method.Post,
        "/meet/start",
        undefined,
        guest ? { title, guest: true } : { title },
        engineOptions(client),
    );
}

/** Asks the Engine for a meeting link signed in for this user. */
async function requestSignedInLink(client: MatrixClient, joinUrl: string): Promise<string> {
    const response = await client.http.authedRequest<{ url: string }>(
        Method.Post,
        "/portal_handoff",
        undefined,
        { url: joinUrl },
        engineOptions(client),
    );
    return response.url;
}

function engineOptions(client: MatrixClient): {
    baseUrl: string;
    prefix: string;
    inhibitLogoutEmit: boolean;
    localTimeoutMs: number;
} {
    return {
        baseUrl: `https://${client.getDomain()}`,
        prefix: "/synapse",
        inhibitLogoutEmit: true,
        localTimeoutMs: 15000,
    };
}

/**
 * The meeting in a card's content, or null. Only an https link is accepted: a card is an
 * ordinary message, and anyone in the room can send one.
 */
export function parseMeeting(value: unknown): Meeting | null {
    if (typeof value !== "object" || value === null) return null;
    const m = value as Record<string, unknown>;
    if (typeof m.join_url !== "string") return null;
    try {
        if (new URL(m.join_url).protocol !== "https:") return null;
    } catch {
        return null;
    }
    return {
        room_id: typeof m.room_id === "string" ? m.room_id : "",
        name: typeof m.name === "string" ? m.name : "",
        meeting_id: typeof m.meeting_id === "string" ? m.meeting_id : "",
        join_url: m.join_url,
        phone: Array.isArray(m.phone) ? m.phone.filter((p): p is string => typeof p === "string") : [],
        expires_at: typeof m.expires_at === "number" ? m.expires_at : 0,
    };
}

function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The dial-in line of a card, or null without access numbers. */
export function dialInText(meeting: Meeting): string | null {
    if (!meeting.phone.length) return null;
    return `Dial in: ${meeting.phone[0]}, meeting ID ${meeting.meeting_id}`;
}

/**
 * The content of the card for a meeting. The fields are picked one by one, so the caller's
 * signed-in link (open_url) never reaches the room.
 */
export function meetingContent(meeting: Meeting): Record<string, unknown> {
    const dialIn = dialInText(meeting);
    const url = meeting.join_url;
    const card: Meeting = {
        room_id: meeting.room_id,
        name: meeting.name,
        meeting_id: meeting.meeting_id,
        join_url: meeting.join_url,
        phone: meeting.phone,
        expires_at: meeting.expires_at,
    };
    return {
        msgtype: MEET_MSGTYPE,
        body: `Started a meeting. Join: ${url}` + (dialIn ? `\n${dialIn}` : ""),
        format: "org.matrix.custom.html",
        formatted_body:
            `Started a meeting. <a href="${escapeHtml(url)}">Join the meeting</a>` +
            (dialIn ? `<br>${escapeHtml(dialIn)}` : ""),
        [MEET_MSGTYPE]: card,
    };
}

function isDesktopApp(): boolean {
    return !!(window as unknown as { electron?: unknown }).electron;
}

/**
 * In a browser, opens the meeting's window now, while the click still counts as a user
 * gesture, so a popup blocker allows it; it goes to the meeting once the Engine answers.
 * The desktop app opens links in the system browser, so it opens the link at the end.
 */
function openPendingWindow(): Window | null {
    if (isDesktopApp()) return null;
    const pending = window.open("", "_blank");
    if (!pending) return null;
    try {
        pending.opener = null;
        pending.document.title = "Starting your meeting…";
        pending.document.body.textContent = "Starting your meeting…";
    } catch {
        // the blank window is still usable without the message
    }
    return pending;
}

/** Opens a meeting link in a new window (the system browser in the desktop app). */
export function openMeeting(url: string, pending: Window | null = null): void {
    if (pending && !pending.closed) {
        pending.location.replace(url);
        return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
}

/** The message for a failed start. */
export function startErrorText(e: unknown): string {
    if (e instanceof MatrixError && e.httpStatus === 403) {
        return "Meetings aren't turned on for your account. Ask your RingRx administrator to turn them on.";
    }
    if (e instanceof MatrixError && e.httpStatus === 429) {
        return "You've started a lot of meetings in the last hour. Try again later.";
    }
    return "The meeting could not be started. Check your connection and try again.";
}

async function showStartError(e: unknown): Promise<void> {
    const { default: Modal } = await import("../Modal");
    const { default: ErrorDialog } = await import("../components/views/dialogs/ErrorDialog");
    Modal.createDialog(ErrorDialog, { title: "Couldn't start the meeting", description: startErrorText(e) });
}

/**
 * The meeting's title; the Engine adds " huddle". A DM: "<caller> & <other>". A room:
 * "<space> - <room>", with the space being viewed when it holds the room, else the room's first
 * parent space; the room alone outside a space.
 */
export function meetingTitle(room: Room, spaces?: SpaceLookup): string {
    const client = room.client;
    const me = client.getSafeUserId();
    const otherId = DMRoomMap.shared()?.getUserIdForRoomId(room.roomId);
    if (otherId) {
        const myName = room.getMember(me)?.name ?? client.getUser(me)?.displayName ?? me;
        const otherName = room.getMember(otherId)?.name ?? otherId;
        return `${myName} & ${otherName}`;
    }
    const parents = spaces?.getParents(room.roomId) ?? [];
    const space = parents.find((parent) => parent.roomId === spaces?.activeSpace) ?? parents[0];
    return space ? `${space.name} - ${room.name}` : room.name;
}

/**
 * The call button: a new meeting, opened for the caller and posted in the room. Never throws.
 * A failure to post the card shows in the timeline as an unsent message, as for any message.
 */
export async function startMeeting(room: Room, spaces?: SpaceLookup, options: MeetingOptions = {}): Promise<void> {
    if (starting.has(room.roomId)) return;
    starting.add(room.roomId);
    const pending = openPendingWindow();
    try {
        let meeting: StartedMeeting;
        try {
            const title = options.title ?? meetingTitle(room, spaces);
            meeting = await requestMeeting(room.client, title, options.guest === true);
        } catch (e) {
            logger.warn(`could not start a meeting: ${e instanceof Error ? e.message : String(e)}`);
            pending?.close();
            await showStartError(e);
            return;
        }
        openMeeting(meeting.open_url || meeting.join_url, pending);
        try {
            // The content is a RingRx msgtype, which the SDK's message types do not list.
            await room.client.sendEvent(room.roomId, EventType.RoomMessage, meetingContent(meeting) as never);
        } catch (e) {
            logger.warn(`could not post the meeting card: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (options.onStarted) {
            try {
                await options.onStarted(meeting);
            } catch (e) {
                logger.warn(`could not hand the guest link over: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
    } finally {
        starting.delete(room.roomId);
    }
}

/**
 * A card's Join button: opens the meeting signed in for this user. When the Engine cannot sign
 * the link in, the plain link opens and the portal asks for a sign-in. Never throws.
 */
export async function joinMeeting(client: MatrixClient, joinUrl: string): Promise<void> {
    const pending = openPendingWindow();
    let url = joinUrl;
    try {
        url = await requestSignedInLink(client, joinUrl);
    } catch (e) {
        logger.warn(`could not sign the meeting link in: ${e instanceof Error ? e.message : String(e)}`);
    }
    openMeeting(url, pending);
}
