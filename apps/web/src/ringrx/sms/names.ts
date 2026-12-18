/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The user's private contact names for the customers of SMS rooms (sms-bridge.md §Contacts). Only
 * this user sees them; they are never written to a room. Kept in memory, and asked again: at the
 * start, when an SMS room appears, after a contact is added here, and on return to the app when the
 * last answer is over 15 minutes old.
 */

import { ClientEvent, RoomStateEvent, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { lookupNames } from "./engine";
import { customerName, smsBot, smsRoom } from "./matrix";
import { SMS_STATE, prettyNumber } from "./protocol";
import { type Room } from "matrix-js-sdk/src/matrix";

const STALE_MS = 15 * 60 * 1000;
const CHUNK = 500;

let names = new Map<string, string>();
let version = 0;
let askedAt = 0;
let current: MatrixClient | null = null;
const listeners = new Set<() => void>();

/** The user's own name for a customer's number, if they saved one. */
export function privateName(remote: string): string | undefined {
    return names.get(remote);
}

/** An SMS room whose customer has no name for this user: shared or private. Offers "Add to contacts". */
export function smsNeedsContact(room: Room): boolean {
    const sms = smsRoom(room);
    return !!sms && customerName(room, sms, privateName) === prettyNumber(sms.remote);
}

export function onSmsNamesChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function smsNamesVersion(): number {
    return version;
}

function changed(): void {
    version++;
    listeners.forEach((listener) => listener());
}

function smsNumbersOf(client: MatrixClient): string[] {
    return [...new Set(client.getRooms().flatMap((room) => smsRoom(room)?.remote ?? []))];
}

/** Asks for these numbers, or for every SMS room's. A failure keeps what is known. */
export async function refreshNames(client: MatrixClient, numbers?: string[]): Promise<void> {
    const all = !numbers;
    const wanted = numbers ?? smsNumbersOf(client);
    let differs = false;
    try {
        for (let i = 0; i < wanted.length; i += CHUNK) {
            const part = wanted.slice(i, i + CHUNK);
            const found = await lookupNames(client, part);
            if (client !== current) return;
            for (const number of part) {
                const name = typeof found[number] === "string" ? found[number].trim() : "";
                if ((names.get(number) ?? "") === name) continue;
                differs = true;
                if (name) names.set(number, name);
                else names.delete(number);
            }
        }
        if (all) askedAt = Date.now();
    } catch {
        // The Engine is not there, or SMS is off for this user: the shared names stay.
    }
    if (differs) changed();
}

/** Starts for a client that is about to start. */
export function startNames(client: MatrixClient): void {
    if (current === client) return;
    current = client;
    if (names.size) {
        names = new Map();
        changed();
    }
    askedAt = 0;
    client.once(ClientEvent.Sync, () => void refreshNames(client));
    client.on(RoomStateEvent.Events, (event: MatrixEvent) => {
        if (event.getType() !== SMS_STATE || event.getSender() !== smsBot(client)) return;
        const remote = event.getContent()?.remote;
        if (typeof remote === "string" && !names.has(remote)) void refreshNames(client, [remote]);
    });
    if (typeof window !== "undefined") {
        window.addEventListener("focus", () => {
            if (current === client && Date.now() - askedAt > STALE_MS) void refreshNames(client);
        });
    }
}

/** For tests. */
export function resetSmsNames(entries: Record<string, string> = {}): void {
    names = new Map(Object.entries(entries));
    current = null;
    changed();
}
