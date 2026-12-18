/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { enable, makeRoom } from "./fixtures";
import { customerName, isSmsCustomer, smsRoom, titleOf } from "./matrix";
import { onSmsNamesChange, privateName, refreshNames, resetSmsNames, smsNeedsContact } from "./names";
import { GHOST } from "./fixtures";

describe("private contact names", () => {
    beforeEach(() => enable());
    afterEach(() => resetSmsNames());

    it("are shown for the customer instead of the number or the shared name, not a name people gave", () => {
        resetSmsNames({ "+15552223333": "Mom" });
        const room = makeRoom({ ghostName: "(555) 222-3333" });
        (room as { name: string }).name = "(555) 000-1111 • Direct SMS • (555) 222-3333";
        expect(titleOf(room, privateName)).toEqual({ title: "Mom", detail: "Direct • (555) 222-3333" });
        expect(customerName(room, smsRoom(room)!, privateName)).toBe("Mom, (555) 222-3333");

        const shared = makeRoom({ ghostName: "Ann Lee" });
        (shared as { name: string }).name = "(555) 000-1111 • Direct SMS • Ann Lee, (555) 222-3333";
        expect(titleOf(shared, privateName)?.title).toBe("Mom");

        const renamed = makeRoom({ ghostName: "Ann Lee" });
        (renamed as { name: string }).name = "(555) 000-1111 • Direct SMS • Knee, (555) 222-3333";
        expect(titleOf(renamed, privateName)?.title).toBe("Knee");
    });

    it('decide where "Add to contacts" is offered: a customer without any name', () => {
        const room = makeRoom({ ghostName: "(555) 222-3333" });
        expect(smsNeedsContact(room)).toBe(true);
        expect(smsNeedsContact(makeRoom({ ghostName: "Ann Lee" }))).toBe(false);
        resetSmsNames({ "+15552223333": "Mom" });
        expect(smsNeedsContact(room)).toBe(false);
        expect(isSmsCustomer(room, GHOST)).toBe(true);
        expect(isSmsCustomer(room, "@jane:rrx.test")).toBe(false);
    });

    it("are asked from the Engine for every SMS room, and tell who listens", async () => {
        const room = makeRoom();
        const request = vi.fn().mockResolvedValue({ names: { "+15552223333": " Mom " } });
        const client = {
            getRooms: () => [room],
            getDomain: () => "rrx.test",
            http: { authedRequest: request },
        } as unknown as MatrixClient;
        const { startNames } = await import("./names");
        (client as unknown as { once: unknown; on: unknown }).once = vi.fn();
        (client as unknown as { on: unknown }).on = vi.fn();
        startNames(client);
        const listener = vi.fn();
        const off = onSmsNamesChange(listener);
        await refreshNames(client);
        expect(request).toHaveBeenCalledWith(
            "POST",
            "/sms/contacts/lookup",
            undefined,
            { numbers: ["+15552223333"] },
            expect.objectContaining({ prefix: "/synapse", baseUrl: "https://rrx.test" }),
        );
        expect(privateName("+15552223333")).toBe("Mom");
        expect(listener).toHaveBeenCalledTimes(1);
        await refreshNames(client); // the same answer changes nothing
        expect(listener).toHaveBeenCalledTimes(1);
        request.mockRejectedValueOnce(new Error("down"));
        await refreshNames(client); // a failure keeps what is known
        expect(privateName("+15552223333")).toBe("Mom");
        request.mockResolvedValueOnce({ names: {} });
        await refreshNames(client); // removed in the portal
        expect(privateName("+15552223333")).toBeUndefined();
        off();
    });
});
