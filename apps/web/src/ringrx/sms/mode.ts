/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The switch of each SMS room: text to the customer, or internal note. Notes stay on until
 * switched back, also after a reload, because a note sent as a text is worse than a text kept as
 * a note.
 */

const NOTE_KEY = "mx_ringrx_sms_note_";

/** Rooms in note mode in this page session; localStorage has them for the next. */
const noteRooms = new Map<string, boolean>();
const listeners = new Set<() => void>();

/** Calls `listener` when the switch of any room changes. Returns an unsubscribe function. */
export function onSmsModeChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function setNoteMode(roomId: string, on: boolean): void {
    if (noteRooms.get(roomId) === on) return;
    noteRooms.set(roomId, on);
    try {
        if (on) localStorage.setItem(NOTE_KEY + roomId, "1");
        else localStorage.removeItem(NOTE_KEY + roomId);
    } catch {
        // no storage: the switch lasts for this page session
    }
    for (const listener of listeners) listener();
}

export function isNoteMode(roomId: string): boolean {
    let on = noteRooms.get(roomId);
    if (on === undefined) {
        try {
            on = localStorage.getItem(NOTE_KEY + roomId) === "1";
        } catch {
            on = false;
        }
        noteRooms.set(roomId, on);
    }
    return on;
}

/** For tests. */
export function resetSmsModes(): void {
    noteRooms.clear();
    listeners.clear();
}
