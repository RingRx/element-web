/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { render, screen, waitFor } from "test-utils-rtl";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import dis from "../../../dispatcher/dispatcher";
import { enable, makeRoom } from "../fixtures";
import { resetSmsNames } from "../names";
import { AddContactDialog, NewTextDialog, matchContacts, typedNumber } from "./RingRxSmsDialogs";

const CONTACTS = [
    { name: "Ann Lee", org: "", shared: true, numbers: [{ type: "mobile", number: "+15552223333" }] },
    { name: "Bob Roe", org: "Acme Dental", shared: false, numbers: [{ type: "work", number: "+15554445555" }] },
];

function engine(answers: Record<string, unknown>): { client: MatrixClient; request: ReturnType<typeof vi.fn> } {
    const request = vi.fn((_m: string, path: string) =>
        answers[path] instanceof Error ? Promise.reject(answers[path]) : Promise.resolve(answers[path]),
    );
    return {
        client: { getDomain: () => "rrx.test", http: { authedRequest: request } } as unknown as MatrixClient,
        request,
    };
}

describe("New text", () => {
    afterEach(() => resetSmsNames());

    it("reads a typed number", () => {
        expect(typedNumber("(555) 222-3333")).toBe("+15552223333");
        expect(typedNumber("1 555 222 3333")).toBe("+15552223333");
        expect(typedNumber("+44 20 7183 8750")).toBe("+442071838750");
        expect(typedNumber("555-2222")).toBeNull();
        expect(typedNumber("Ann")).toBeNull();
    });

    it("finds contacts by name, company or number", () => {
        expect(matchContacts(CONTACTS, "ann").map((m) => m.number)).toEqual(["+15552223333"]);
        expect(matchContacts(CONTACTS, "dental").map((m) => m.contact.name)).toEqual(["Bob Roe"]);
        expect(matchContacts(CONTACTS, "4445").map((m) => m.contact.name)).toEqual(["Bob Roe"]);
        expect(matchContacts(CONTACTS, " ")).toEqual([]);
    });

    it("opens the conversation of a contact from the chosen number, and the room", async () => {
        const { client, request } = engine({
            "/sms/numbers": {
                numbers: [
                    { did: "+15550001111", name: "Jane Doe", group: false },
                    { did: "+15550009999", name: "Front Desk", group: true },
                ],
            },
            "/sms/contacts/list": { contacts: CONTACTS },
            "/sms/start": { room_id: "!new:rrx.test" },
        });
        const dispatch = vi.spyOn(dis, "dispatch");
        const onFinished = vi.fn();
        render(<NewTextDialog client={client} onFinished={onFinished} />);
        await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Text from" }), "+15550009999");
        await userEvent.type(screen.getByRole("textbox", { name: "Name or phone number" }), "ann");
        await userEvent.click(await screen.findByRole("option", { name: /Ann Lee/ }));
        await waitFor(() => expect(onFinished).toHaveBeenCalled());
        expect(request).toHaveBeenCalledWith(
            "POST",
            "/sms/start",
            undefined,
            { did: "+15550009999", remote: "+15552223333" },
            expect.anything(),
        );
        expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ room_id: "!new:rrx.test" }));
    });

    it("texts a typed number, also with too many contacts to list, and says why it could not", async () => {
        const refused = Object.assign(new Error("no"), { data: { error: "not_your_number" } });
        const { client } = engine({
            "/sms/numbers": { numbers: [{ did: "+15550001111", name: "Jane Doe", group: false }] },
            "/sms/contacts/list": { too_many: true },
            "/sms/start": refused,
        });
        render(<NewTextDialog client={client} onFinished={vi.fn()} />);
        expect(await screen.findByText(/too many contacts/)).toBeInTheDocument();
        await userEvent.type(screen.getByRole("textbox"), "555 777 8888{Enter}");
        expect(await screen.findByRole("alert")).toHaveTextContent("You can't text from this number.");
    });

    it("tells a user with no number", async () => {
        const { client } = engine({ "/sms/numbers": { numbers: [] }, "/sms/contacts/list": { contacts: [] } });
        render(<NewTextDialog client={client} onFinished={vi.fn()} />);
        expect(await screen.findByRole("alert")).toHaveTextContent("You have no number to text from");
    });
});

describe("Add to contacts", () => {
    it("saves a shared contact with the room's numbers, and asks for the names again", async () => {
        enable();
        const room = makeRoom();
        const request = room.client.http.authedRequest as ReturnType<typeof vi.fn>;
        request.mockImplementation((_m: string, path: string) =>
            Promise.resolve(path === "/sms/contacts/lookup" ? { names: {} } : {}),
        );
        (room.client as unknown as { getRooms: unknown }).getRooms = () => [room];
        const onFinished = vi.fn();
        render(<AddContactDialog room={room} onFinished={onFinished} />);
        await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Ann Lee");
        await userEvent.click(screen.getByRole("radio", { name: /Everyone/ }));
        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        await waitFor(() => expect(onFinished).toHaveBeenCalled());
        expect(request).toHaveBeenCalledWith(
            "POST",
            "/sms/contacts",
            undefined,
            { contact_name: "Ann Lee", contact_number: "+15552223333", shared: true, did: "+15550001111" },
            expect.anything(),
        );
        expect(request).toHaveBeenCalledWith(
            "POST",
            "/sms/contacts/lookup",
            undefined,
            { numbers: ["+15552223333"] },
            expect.anything(),
        );
    });
});
