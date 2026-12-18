/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * "New text": choose a contact or type a number, and the number to text from; the conversation
 * opens (sending nothing). "Add to contacts": names the customer of an SMS room, for the user only
 * or for everyone in the account.
 */

import React, { type JSX, useEffect, useMemo, useState } from "react";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import Modal from "../../../Modal";
import dis from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";
import { type ViewRoomPayload } from "../../../dispatcher/payloads/ViewRoomPayload";
import BaseDialog from "../../../components/views/dialogs/BaseDialog";
import { MatrixClientPeg } from "../../../MatrixClientPeg";
import {
    addContact,
    listContacts,
    refusalCode,
    smsNumbers,
    startText,
    type SmsContact,
    type SmsNumber,
} from "../engine";
import { smsRoom } from "../matrix";
import { refreshNames } from "../names";
import { prettyNumber } from "../protocol";

/** What the user is told when the Engine refuses. */
const REFUSED: Record<string, string> = {
    not_your_number: "You can't text from this number.",
    bad_number: "That is not a phone number you can text.",
    bad_name: "Enter a name.",
    contacts_full: "Your account has no room for more contacts.",
    chat_off: "Text messaging in chat is turned off for your account.",
    no_sms_right: "You don't have permission to send texts.",
    sms_unavailable: "Text messaging is not available right now. Try again in a moment.",
};

function errorText(error: unknown): string {
    return REFUSED[refusalCode(error)] ?? "That did not work. Try again in a moment.";
}

/** The digits of what was typed, as a US number "+1…", when it can be one. */
export function typedNumber(text: string): string | null {
    const digits = text.replace(/\D/g, "");
    if (/[a-z]/i.test(text)) return null;
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
    if (digits.length > 11 && digits.length <= 15 && text.trim().startsWith("+")) return `+${digits}`;
    return null;
}

/** The contacts that match what was typed: by name, company or number. At most 50. */
export function matchContacts(
    contacts: SmsContact[],
    text: string,
): { contact: SmsContact; number: string; type: string }[] {
    const query = text.trim().toLowerCase();
    const digits = text.replace(/\D/g, "");
    if (!query) return [];
    const out: { contact: SmsContact; number: string; type: string }[] = [];
    for (const contact of contacts) {
        const named = contact.name.toLowerCase().includes(query) || contact.org.toLowerCase().includes(query);
        for (const { number, type } of contact.numbers) {
            if (named || (digits.length >= 3 && number.replace(/\D/g, "").includes(digits)))
                out.push({ contact, number, type });
        }
        if (out.length >= 50) break;
    }
    return out.slice(0, 50);
}

function fromText(n: SmsNumber): string {
    return `${prettyNumber(n.did)} (${n.group ? `${n.name} group` : n.name})`;
}

const ROW_STYLE: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    width: "100%",
    gap: "var(--cpd-space-3x)",
    padding: "var(--cpd-space-2x) var(--cpd-space-3x)",
    border: "none",
    borderRadius: "var(--cpd-space-2x)",
    background: "none",
    textAlign: "start",
    cursor: "pointer",
    font: "var(--cpd-font-body-md-regular)",
    color: "var(--cpd-color-text-primary)",
};

const INPUT_STYLE: React.CSSProperties = {
    width: "100%",
    boxSizing: "border-box",
    padding: "var(--cpd-space-2x) var(--cpd-space-3x)",
    border: "1px solid var(--cpd-color-border-interactive-primary)",
    borderRadius: "var(--cpd-space-2x)",
    font: "var(--cpd-font-body-md-regular)",
};

export function NewTextDialog({ client, onFinished }: { client: MatrixClient; onFinished: () => void }): JSX.Element {
    const [numbers, setNumbers] = useState<SmsNumber[] | null>(null);
    const [contacts, setContacts] = useState<SmsContact[] | null | undefined>(undefined);
    const [from, setFrom] = useState("");
    const [text, setText] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        smsNumbers(client).then(
            (list) => {
                setNumbers(list);
                setFrom(list[0]?.did ?? "");
            },
            (e) => {
                setNumbers([]);
                setError(errorText(e));
            },
        );
        listContacts(client).then(setContacts, () => setContacts(null));
    }, [client]);

    const typed = typedNumber(text);
    const matches = useMemo(() => matchContacts(contacts ?? [], text), [contacts, text]);

    const open = async (remote: string): Promise<void> => {
        if (!from || busy) return;
        setBusy(true);
        setError("");
        try {
            const roomId = await startText(client, from, remote);
            dis.dispatch<ViewRoomPayload>({ action: Action.ViewRoom, room_id: roomId, metricsTrigger: undefined });
            onFinished();
        } catch (e) {
            setError(errorText(e));
            setBusy(false);
        }
    };

    let body: JSX.Element;
    if (numbers === null) {
        body = <p>Loading…</p>;
    } else if (!numbers.length) {
        body = <p role="alert">{error || "You have no number to text from. Ask your administrator."}</p>;
    } else {
        body = (
            <>
                <label style={{ display: "block", marginBlockEnd: "var(--cpd-space-3x)" }}>
                    From{" "}
                    {numbers.length > 1 ? (
                        <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Text from">
                            {numbers.map((n) => (
                                <option key={n.did} value={n.did}>
                                    {fromText(n)}
                                </option>
                            ))}
                        </select>
                    ) : (
                        <strong>{fromText(numbers[0])}</strong>
                    )}
                </label>
                <input
                    autoFocus
                    style={INPUT_STYLE}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" && typed) void open(typed);
                    }}
                    placeholder={contacts === null ? "Phone number" : "Name or phone number"}
                    aria-label="Name or phone number"
                />
                {contacts === null && (
                    <p style={{ color: "var(--cpd-color-text-secondary)" }}>
                        Your account has too many contacts to search here. Type the number.
                    </p>
                )}
                <div role="listbox" aria-label="Who to text" style={{ marginBlockStart: "var(--cpd-space-2x)" }}>
                    {typed && (
                        <button
                            type="button"
                            role="option"
                            aria-selected={false}
                            style={ROW_STYLE}
                            disabled={busy}
                            onClick={() => void open(typed)}
                        >
                            <span>Text {prettyNumber(typed)}</span>
                        </button>
                    )}
                    {matches.map(({ contact, number, type }) => (
                        <button
                            key={`${contact.name}|${number}`}
                            type="button"
                            role="option"
                            aria-selected={false}
                            style={ROW_STYLE}
                            disabled={busy}
                            onClick={() => void open(number)}
                        >
                            <span>
                                {contact.name || contact.org}
                                {contact.shared ? "" : " (private)"}
                            </span>
                            <span style={{ color: "var(--cpd-color-text-secondary)" }}>
                                {type ? `${type} ` : ""}
                                {prettyNumber(number)}
                            </span>
                        </button>
                    ))}
                </div>
                {error && (
                    <p role="alert" style={{ color: "var(--cpd-color-text-critical-primary)" }}>
                        {error}
                    </p>
                )}
                <p style={{ color: "var(--cpd-color-text-secondary)", font: "var(--cpd-font-body-sm-regular)" }}>
                    Opening the conversation sends nothing.
                </p>
            </>
        );
    }
    return (
        <BaseDialog className="mx_RingRxNewText" title="New text" onFinished={onFinished}>
            {body}
        </BaseDialog>
    );
}

export function AddContactDialog({ room, onFinished }: { room: Room; onFinished: () => void }): JSX.Element {
    const sms = smsRoom(room);
    const [name, setName] = useState("");
    const [shared, setShared] = useState(false);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    if (!sms) return <BaseDialog title="Add to contacts" onFinished={onFinished} />;

    const save = async (): Promise<void> => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            await addContact(room.client, { name: name.trim(), number: sms.remote, shared, did: sms.did });
            await refreshNames(room.client, [sms.remote]);
            onFinished();
        } catch (e) {
            setError(errorText(e));
            setBusy(false);
        }
    };

    return (
        <BaseDialog className="mx_RingRxAddContact" title="Add to contacts" onFinished={onFinished}>
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                }}
            >
                <p>{prettyNumber(sms.remote)}</p>
                <input
                    autoFocus
                    style={INPUT_STYLE}
                    value={name}
                    maxLength={100}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Name"
                    aria-label="Name"
                />
                <fieldset style={{ border: "none", padding: 0, marginBlock: "var(--cpd-space-3x)" }}>
                    <label style={{ display: "block" }}>
                        <input type="radio" name="who" checked={!shared} onChange={() => setShared(false)} /> Only me
                        (private)
                    </label>
                    <label style={{ display: "block" }}>
                        <input type="radio" name="who" checked={shared} onChange={() => setShared(true)} /> Everyone in
                        my account (shared). Everyone in this conversation sees the name.
                    </label>
                </fieldset>
                {error && (
                    <p role="alert" style={{ color: "var(--cpd-color-text-critical-primary)" }}>
                        {error}
                    </p>
                )}
                <button type="submit" className="mx_Dialog_primary" disabled={busy || !name.trim()}>
                    Save
                </button>
            </form>
        </BaseDialog>
    );
}

/** Opens "New text". */
export function openNewText(): void {
    const client = MatrixClientPeg.get();
    if (client) Modal.createDialog(NewTextDialog, { client });
}

export function openAddContact(room: Room): void {
    Modal.createDialog(AddContactDialog, { room });
}
