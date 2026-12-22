/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Key bindings (ptt-desktop-hotkeys.md §2, §3, §8): what may be bound, written as Electron
 * accelerators ("Ctrl+Alt+1"), so the same string works in the window and as a global key. No
 * imports.
 */

export type Action = "talk" | "talk_room" | "select_room" | "stop";

export interface Binding {
    id: string;
    action: Action;
    /** The room of talk_room and select_room. */
    room?: string;
    keys: string;
}

export const ACTION_LABEL: Record<Action, string> = {
    talk: "Talk (selected room)",
    talk_room: "Talk to a room",
    select_room: "Select a room",
    stop: "Stop talking",
};

/** The fields of a KeyboardEvent that are used. */
export interface KeyLike {
    code: string;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
}

const MODIFIER_CODES = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/;

/** The accelerator name of a key's code, or null for a modifier or a key that cannot be bound. */
export function keyName(code: string): string | null {
    if (MODIFIER_CODES.test(code)) return null;
    let m: RegExpMatchArray | null;
    if ((m = code.match(/^Key([A-Z])$/))) return m[1];
    if ((m = code.match(/^Digit([0-9])$/))) return m[1];
    if ((m = code.match(/^F([1-9]|1[0-9]|2[0-4])$/))) return `F${m[1]}`;
    if ((m = code.match(/^Numpad([0-9])$/))) return `num${m[1]}`;
    const named: Record<string, string> = {
        Space: "Space",
        Enter: "Enter",
        Backquote: "`",
        Minus: "-",
        Equal: "=",
        BracketLeft: "[",
        BracketRight: "]",
        Semicolon: ";",
        Quote: "'",
        Comma: ",",
        Period: ".",
        Slash: "/",
        Backslash: "\\",
        Insert: "Insert",
        Delete: "Delete",
        Home: "Home",
        End: "End",
        PageUp: "PageUp",
        PageDown: "PageDown",
        ArrowUp: "Up",
        ArrowDown: "Down",
        ArrowLeft: "Left",
        ArrowRight: "Right",
        Pause: "Pause",
        ScrollLock: "Scrolllock",
        NumpadAdd: "numadd",
        NumpadSubtract: "numsub",
        NumpadMultiply: "nummult",
        NumpadDivide: "numdiv",
        NumpadDecimal: "numdec",
        NumpadEnter: "Enter",
    };
    return named[code] ?? null;
}

/** The accelerator of a key press ("Ctrl+Alt+1"), or null while only modifiers are down. */
export function accelerator(e: KeyLike): string | null {
    const key = keyName(e.code);
    if (!key) return null;
    const parts: string[] = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Super");
    parts.push(key);
    return parts.join("+");
}

/** The key of an accelerator, without its modifiers. */
export function mainKey(accel: string): string {
    return accel.split("+").at(-1) ?? "";
}

/**
 * Whether a key may be bound (§3): it must not fire while the operator types, so it needs Ctrl, Alt
 * or Super, or a key nobody types with (F13–F24, which pedals and desk switches send).
 */
export function allowed(accel: string): { ok: true } | { ok: false; reason: string } {
    const parts = accel.split("+");
    const key = parts.at(-1) ?? "";
    if (!key || parts.length === 0) return { ok: false, reason: "Press a key." };
    if (/^F(1[3-9]|2[0-4])$/.test(key)) return { ok: true };
    if (parts.slice(0, -1).some((p) => p === "Ctrl" || p === "Alt" || p === "Super")) return { ok: true };
    return {
        ok: false,
        reason: "Use Ctrl, Alt or the Windows/Command key with it, or F13–F24, so typing never transmits.",
    };
}

/** Bindings that clash: the same keys twice. */
export function clashes(bindings: Binding[]): string[] {
    const seen = new Map<string, string>();
    const out: string[] = [];
    for (const b of bindings) {
        if (seen.has(b.keys)) out.push(b.id);
        else seen.set(b.keys, b.id);
    }
    return out;
}

const STORAGE_KEY = "ringrx_ptt_hotkeys";

/** Bindings are per machine (§8): local storage. */
export function loadBindings(storage: Pick<Storage, "getItem"> | undefined): Binding[] {
    try {
        const raw = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "[]");
        if (!Array.isArray(raw)) return [];
        return raw.filter(
            (b): b is Binding =>
                typeof b?.id === "string" &&
                typeof b?.keys === "string" &&
                ["talk", "talk_room", "select_room", "stop"].includes(b?.action) &&
                (b.action === "talk" || b.action === "stop" || typeof b.room === "string"),
        );
    } catch {
        return [];
    }
}

export function saveBindings(storage: Pick<Storage, "setItem"> | undefined, bindings: Binding[]): void {
    try {
        storage?.setItem(STORAGE_KEY, JSON.stringify(bindings));
    } catch {
        // private mode or full: the bindings last for this session
    }
}
