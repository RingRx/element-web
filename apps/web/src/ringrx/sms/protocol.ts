/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The contract with the bridge, and the words for it. No imports: no SDK, no browser, no React.
 */

export const SMS_STATE = "com.ringrx.sms";
export const SMS_NOTE_MSGTYPE = "com.ringrx.sms.note";
export const SMS_STATUS_EVENT = "com.ringrx.sms.status";
export const SMS_REQUEST_EVENT = "com.ringrx.sms.request";
/** On a message that the bot posts for a text sent from the portal or the phone app. */
export const SMS_SENT_ELSEWHERE = "com.ringrx.sms.sent";
/** The bot that makes the rooms and encrypts for the customers. */
export const SMS_BOT_LOCALPART = "@ringrx-sms";
/** The users that stand for customers, @_sms_<hash>. */
export const SMS_GHOST_PREFIX = "@_sms_";

type Content = Record<string, unknown>;

/** What a client needs of an SMS room. */
export interface SmsRoom {
    /** The customer's number, as +15552223333. */
    remote: string;
    /** Our number, as +15550001111. */
    did: string;
    /** The group whose number it is, in a group SMS. */
    group: string | null;
    /** The user that stands for the customer. */
    ghost: string;
    /** MMS_LAUNCH: files can be sent. This field goes when pictures are launched. */
    mms: boolean;
    /** The customer sent STOP: no texts can be sent. */
    optedOut: boolean;
}

/** Reads the content of com.ringrx.sms. The caller has checked that the bot sent it. */
export function parseSmsRoom(content: Content): SmsRoom | null {
    const { remote, ghost, did, group, mms, opted_out: optedOut } = content;
    if (typeof remote !== "string" || typeof ghost !== "string") return null;
    const name = (group as { name?: unknown } | undefined | null)?.name;
    return {
        remote,
        ghost,
        did: typeof did === "string" ? did : "",
        group: typeof name === "string" && name ? name : null,
        mms: mms === true,
        optedOut: optedOut === true,
    };
}

/** A number as people write it. The same as the bridge's, which names rooms with it. */
export function prettyNumber(number: string): string {
    const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(number);
    return m ? `(${m[1]}) ${m[2]}-${m[3]}` : number;
}

/** The customer: the contact's name and the number, or the number alone. `name`: the ghost's name. */
export function customerLabel(sms: SmsRoom, name: string | undefined, privateName?: string): string {
    const number = prettyNumber(sms.remote);
    if (privateName) return `${privateName}, ${number}`;
    return !name || [sms.ghost, number, sms.remote].includes(name) ? number : `${name}, ${number}`;
}

/**
 * A conversation in the room list and the header: the customer is the title, and below it what kind
 * it is (Direct, or Group and the group).
 */
export interface SmsTitle {
    title: string;
    detail: string;
}

/** A part of a room's name: "Ann Lee, (555) 222-3333", or the number alone. Gives the name, or "". */
function nameIn(part: string, number: string): string {
    const name = part.endsWith(`, ${number}`) ? part.slice(0, -number.length - 2) : part;
    return name === number ? "" : name;
}

/**
 * Splits the name that the bridge gives a room, which names both parties (for the archive):
 * "Ryan Lee, (555) 000-1111 • Direct SMS • Ann Lee, (555) 222-3333", or
 * "Front Desk, (555) 000-1111 • Group SMS • Ann Lee, (555) 222-3333". Also the first names, such as
 * "Ann Lee • Direct SMS". Null: a name without the kind, which is shown as it is. The number goes
 * below a customer's name, so that it is always in sight.
 */
/**
 * `privateName`: the viewer's own name for the customer. It replaces the customer's part when that is
 * the number or the shared contact's name (`sharedName`), not a name that people gave the room.
 */
export function smsTitle(sms: SmsRoom, roomName: string, sharedName?: string, privateName?: string): SmsTitle | null {
    const number = prettyNumber(sms.remote);
    const m = /^(?:(.*?) • )?(Direct|Group) SMS(?: • (.*))?$/.exec(roomName);
    if (!m) return null;
    const [, ours = "", kind, theirs] = m;
    let customer = nameIn(theirs ?? (kind === "Direct" ? ours : ""), number);
    if (privateName && (!customer || customer === sharedName)) customer = privateName;
    const title = customer || number;
    if (kind === "Direct") return { title, detail: customer ? `Direct • ${number}` : "Direct SMS" };
    const group = nameIn(ours, prettyNumber(sms.did)) || sms.group || ours;
    const detail = group ? `Group • ${group}` : "Group SMS";
    return { title, detail: customer ? `${detail} • ${number}` : detail };
}

/** The number that a text goes out from, as people know it. */
export function fromLabel(sms: SmsRoom): string {
    return sms.group ? `the ${sms.group} number` : prettyNumber(sms.did);
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

const NOTE_PREFIX = "Internal note: ";
const WORDS = ["m.text", "m.emote", "m.notice"];
const FILES = ["m.image", "m.video", "m.audio", "m.file"];

/** Whether a message type is words that a person wrote. */
export const isWords = (msgtype: unknown): boolean => WORDS.includes(msgtype as string);

/** Whether a message type is a file. */
export const isFile = (msgtype: unknown): boolean => FILES.includes(msgtype as string);

function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** An internal note with the words of a message. Its label is part of it, for every client. */
export function toNote(content: Content): Content {
    const body = String(content.body ?? "");
    const html =
        content.format === "org.matrix.custom.html" && typeof content.formatted_body === "string"
            ? content.formatted_body
            : escapeHtml(body).replace(/\n/g, "<br>");
    return {
        ...content,
        msgtype: SMS_NOTE_MSGTYPE,
        body: NOTE_PREFIX + body,
        format: "org.matrix.custom.html",
        formatted_body: `<strong>${NOTE_PREFIX.trim()}</strong> ${html}`,
    };
}

/** A text: without formatting, because the customer gets the plain body, and the room shows that. */
export function toText(content: Content): Content {
    const text = { ...content };
    delete text.format;
    delete text.formatted_body;
    return text;
}

// ---------------------------------------------------------------------------
// What became of a text
// ---------------------------------------------------------------------------

export interface SmsStatus {
    kind: "pending" | "sent" | "delivered" | "failed" | "unconfirmed";
    text: string;
}

/** A com.ringrx.sms.status event of the bot. */
export interface SmsReport {
    ts: number;
    status: unknown;
    reason?: unknown;
}

/** Why a text was not sent: the codes of the bridge and the Engine (MatrixSms). */
const NOT_SENT: Record<string, string> = {
    not_encrypted: "it was not encrypted. Send it again.",
    unreadable: "it could not be read. Send it again.",
    device_unknown: "your sign-in is not verified. Sign out, sign in, and send it again.",
    picture: "picture messages are not available yet.",
    edit: "a text that was sent can't be changed.",
    type: "this kind of message can't be sent as a text.",
    opted_out: "the customer opted out of texts.",
    late: "it could not be sent in time. Send it again.",
    chat_off: "text messaging in chat is turned off for your account.",
    account_blocked: "your account can't send texts now.",
    not_allowed: "you can't send texts from this number.",
    no_sms_right: "you don't have permission to send texts.",
    number_gone: "this number is no longer in your account.",
    number_no_sms: "this number can't send texts.",
    trial_number: "trial numbers can't send texts from chat.",
    limit: "too many texts were sent. Try again later.",
    bad_number: "the customer's number is not valid.",
    too_long: "it is too long. The limit is 1,600 characters.",
    bad_request: "there was a problem with the message.",
};

/** How long a text with no report is shown as being sent: the bridge's window, and some. */
const PENDING_MS = 11 * 60 * 1000;

/** What to show for a text that was posted at `ts`, from the bot's reports. Null: nothing. */
export function describeStatus(reports: SmsReport[], ts: number, now: number): SmsStatus | null {
    // The newest counts. In the same millisecond, "sent" came first.
    const last = reports.reduce<SmsReport | undefined>(
        (best, r) => (!best || r.ts > best.ts || (r.ts === best.ts && best.status === "sent") ? r : best),
        undefined,
    );
    const reason = last?.reason;
    switch (last?.status) {
        case "sent":
            return { kind: "sent", text: "Sent" };
        case "delivered":
            return { kind: "delivered", text: "Delivered" };
        case "failed": {
            if (typeof reason === "string" && Object.hasOwn(NOT_SENT, reason)) {
                return { kind: "failed", text: `Not sent: ${NOT_SENT[reason]}` };
            }
            const code = typeof reason === "string" && /^[\w .-]{1,40}$/.test(reason) ? ` (code ${reason})` : "";
            return { kind: "failed", text: `Not delivered: the phone company refused it${code}.` };
        }
        case "unconfirmed":
            return {
                kind: "unconfirmed",
                text: "Not confirmed: it may have been delivered. Check before you send it again.",
            };
    }
    return now - ts < PENDING_MS ? { kind: "pending", text: "Sending…" } : null;
}
