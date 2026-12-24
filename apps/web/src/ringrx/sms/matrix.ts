/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * SMS rooms in Matrix: what is one, what the bot reported, removing a colleague, and which device
 * encrypted for a customer. Only the SDK: no Element code and no React.
 */

import {
    ClientPrefix,
    Method,
    RelationType,
    type MatrixClient,
    type MatrixEvent,
    type Relations,
    type Room,
    type RoomMember,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

import { smsEnabled } from "./flag";
import {
    SMS_BOT_LOCALPART,
    SMS_GHOST_PREFIX,
    SMS_NOTE_MSGTYPE,
    SMS_REQUEST_EVENT,
    SMS_SENT_ELSEWHERE,
    SMS_STATE,
    SMS_STATUS_EVENT,
    customerLabel,
    describeStatus,
    isFile,
    parseSmsRoom,
    smsTitle,
    type SmsRoom,
    type SmsStatus,
    type SmsTitle,
} from "./protocol";

/** The bot of this server. */
export function smsBot(client: MatrixClient): string {
    return `${SMS_BOT_LOCALPART}:${client.getDomain()}`;
}

/** The SMS conversation of a room, or null. Only the state that the bot set counts. */
export function smsRoom(room: Room | null | undefined): SmsRoom | null {
    if (!room || !smsEnabled()) return null;
    const event = room.currentState?.getStateEvents(SMS_STATE, "");
    return event && event.getSender() === smsBot(room.client) ? parseSmsRoom(event.getContent()) : null;
}

export function isSmsRoom(room: Room | null | undefined): boolean {
    return smsRoom(room) !== null;
}

/** The customer of a room, as people see it. */
export function customerName(room: Room, sms: SmsRoom, nameOf?: (remote: string) => string | undefined): string {
    return customerLabel(sms, room.getMember(sms.ghost)?.rawDisplayName, nameOf?.(sms.remote));
}

/** Whether the user is the customer (the ghost) of this SMS room. */
export function isSmsCustomer(room: Room, userId: string): boolean {
    return smsRoom(room)?.ghost === userId;
}

/** The title of an SMS room and the line below it, or null for another room. */
export function titleOf(room: Room, nameOf?: (remote: string) => string | undefined): SmsTitle | null {
    const sms = smsRoom(room);
    return sms && smsTitle(sms, room.name, room.getMember(sms.ghost)?.rawDisplayName, nameOf?.(sms.remote));
}

/** Whether a room is a group SMS: a conversation on a group's number, not a person's. */
export function isGroupSms(room: Room | null | undefined): boolean {
    const sms = smsRoom(room);
    return !!sms && (sms.group !== null || /^Group\b/.test(titleOf(room!)?.detail ?? ""));
}

/**
 * The customer's picture: that of the user that stands for them (the bridge gives it a phone), if
 * any. The one place that chooses it, so that a contact's own picture can come first here later.
 */
export function customerAvatarUrl(room: Room): string | undefined {
    const sms = smsRoom(room);
    return (sms && room.getMember(sms.ghost)?.getMxcAvatarUrl()) || undefined;
}

export function isNote(event: MatrixEvent | undefined | null): boolean {
    return event?.getContent()?.msgtype === SMS_NOTE_MSGTYPE;
}

/** Whether a message goes, or went, to the customer's phone. */
function isOutgoing(room: Room, sms: SmsRoom, event: MatrixEvent): boolean {
    if (event.getType() !== "m.room.message" || event.isRedacted() || event.isDecryptionFailure()) return false;
    const { msgtype, [SMS_SENT_ELSEWHERE]: elsewhere } = event.getContent();
    const sender = event.getSender();
    if (sender === smsBot(room.client)) return typeof elsewhere === "object";
    // The bridge answers for these; everything else in the room is internal.
    return sender !== sms.ghost && (msgtype === "m.text" || msgtype === "m.emote" || isFile(msgtype));
}

/** The bot's reports about a message, once there is one. */
export function smsReports(room: Room | null | undefined, event: MatrixEvent): Relations | undefined {
    return room?.relations.getChildEventsForEvent(event.getId()!, RelationType.Reference, SMS_STATUS_EVENT);
}

/** Messages whose reports were asked of the server in this session. */
const reportsAsked = new Set<string>();

/**
 * Asks the server for the bot's reports about a text that shows none, once per session, and files
 * them under it. Needed after a fresh sign-in: with threads on, the SDK drops a relation whose
 * message is not loaded yet (Room.eventShouldLiveIn: it may belong to an unknown thread), and the
 * first sync brings reports newer than their messages. Filing a report wakes the Status display
 * (RelationsCreated). In an encrypted room the SDK decrypts and keeps only the status type.
 */
export async function loadSmsReports(
    room: Room | null | undefined,
    event: MatrixEvent,
    now = Date.now(),
): Promise<void> {
    const sms = smsRoom(room);
    const id = event.getId();
    if (!sms || !room || !id || event.status !== null || reportsAsked.has(id) || !isOutgoing(room, sms, event)) return;
    // A text just sent: its reports come with the sync, after it.
    if (now - event.getTs() < 60_000) return;
    if (smsReports(room, event)?.getRelations().length) return;
    reportsAsked.add(id);
    try {
        const { events } = await room.client.relations(room.roomId, id, RelationType.Reference, SMS_STATUS_EVENT);
        const timelineSet = room.getUnfilteredTimelineSet();
        await Promise.all(events.map((report) => room.relations.aggregateChildEvent(report, timelineSet, event)));
    } catch {
        reportsAsked.delete(id); // offline: ask again the next time it is shown
    }
}

/** For tests. */
export function resetSmsReports(): void {
    reportsAsked.clear();
}

/** What became of a text, or null when there is nothing to show. */
export function smsStatus(room: Room | null | undefined, event: MatrixEvent, now = Date.now()): SmsStatus | null {
    const sms = smsRoom(room);
    // With a send status the message is not on the server yet: Element shows that itself.
    if (!sms || !room || event.status !== null || !isOutgoing(room, sms, event)) return null;
    const bot = smsBot(room.client);
    const reports = (smsReports(room, event)?.getRelations() ?? [])
        .filter((report) => report.getSender() === bot)
        .map((report) => ({ ts: report.getTs(), ...(report.getContent() as { status: unknown; reason?: unknown }) }));
    return describeStatus(reports, event.getTs(), now);
}

/** Whether this user can have `member` removed: a colleague in an SMS room, not oneself. */
export function canRemoveFromSms(room: Room, member: RoomMember): boolean {
    const me = room.client.getSafeUserId();
    if (!isSmsRoom(room) || member.userId === me || room.getMyMembership() !== KnownMembership.Join) return false;
    const suffix = `:${room.client.getDomain()}`;
    if (!member.userId.endsWith(suffix) || member.userId.startsWith("@_")) return false;
    if (["@ringrx", SMS_BOT_LOCALPART].includes(member.userId.slice(0, -suffix.length))) return false;
    return [KnownMembership.Join, KnownMembership.Invite].includes(member.membership as KnownMembership);
}

/**
 * Asks the bot to remove a colleague: members have equal power, and Matrix lets nobody remove an
 * equal. Sent as it is, not through client.sendEvent, which would encrypt it: the bridge reads
 * requests without keys. It holds user IDs only.
 */
export async function removeFromSms(room: Room, userId: string): Promise<void> {
    const { client, roomId } = room;
    await client.http.authedRequest(
        Method.Put,
        `/rooms/${encodeURIComponent(roomId)}/send/${SMS_REQUEST_EVENT}/${encodeURIComponent(client.makeTxnId())}`,
        undefined,
        { action: "remove", user_id: userId },
        { prefix: ClientPrefix.V3 },
    );
}

/** Whether a message of a customer was encrypted by a device that our SMS bot has signed. */
export async function encryptedBySmsBot(client: MatrixClient, event: MatrixEvent): Promise<boolean> {
    const sms = smsRoom(client.getRoom(event.getRoomId()));
    const crypto = client.getCrypto();
    const sender = event.getSender();
    const key = event.getSenderKey();
    if (!sms || !crypto || !key || sender !== sms.ghost) return false;
    if (!sender.startsWith(SMS_GHOST_PREFIX) || !sender.endsWith(`:${client.getDomain()}`)) return false;

    const bot = smsBot(client);
    const devices = (await crypto.getUserDeviceInfo([bot], true)).get(bot);
    for (const device of devices?.values() ?? []) {
        if (device.getIdentityKey() !== key) continue;
        const status = await crypto.getDeviceVerificationStatus(bot, device.deviceId);
        return status?.signedByOwner === true;
    }
    return false;
}
