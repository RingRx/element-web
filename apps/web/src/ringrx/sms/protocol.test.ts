/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import {
    customerLabel,
    describeStatus,
    fromLabel,
    parseSmsRoom,
    prettyNumber,
    smsTitle,
    toNote,
    toText,
    type SmsReport,
} from "./protocol";

const GHOST = "@_sms_abc:rrx.test";
const ROOM = { remote: "+15552223333", did: "+15550001111", group: null, ghost: GHOST, mms: false, optedOut: false };

describe("protocol", () => {
    it("reads the state of a room", () => {
        const state = { remote: "+15552223333", did: "+15550001111", ghost: GHOST, mms: false, opted_out: false };
        expect(parseSmsRoom(state)).toEqual(ROOM);
        expect(parseSmsRoom({ ...state, group: { id: 7, name: "Front Desk" } })?.group).toBe("Front Desk");
        for (const group of [null, {}, { name: 5 }, "x"]) expect(parseSmsRoom({ ...state, group })?.group).toBeNull();
        expect(parseSmsRoom({ ...state, mms: true, opted_out: true })).toEqual({
            ...ROOM,
            mms: true,
            optedOut: true,
        });
        expect(parseSmsRoom({})).toBeNull();
        expect(parseSmsRoom({ remote: 5, ghost: GHOST })).toBeNull();
    });

    it("names the customer", () => {
        expect(prettyNumber("+15552223333")).toBe("(555) 222-3333");
        expect(prettyNumber("+442071838750")).toBe("+442071838750");
        expect(customerLabel(ROOM, "Ann Lee")).toBe("Ann Lee, (555) 222-3333");
        for (const name of ["(555) 222-3333", "+15552223333", GHOST, "", undefined]) {
            expect(customerLabel(ROOM, name)).toBe("(555) 222-3333");
        }
    });

    it("names a room by the customer, with the kind below it", () => {
        const group = { ...ROOM, group: "Front Desk" };
        expect(smsTitle(group, "Front Desk, (555) 000-1111 • Group SMS • (555) 222-3333")).toEqual({
            title: "(555) 222-3333",
            detail: "Group • Front Desk",
        });
        expect(smsTitle(group, "Front Desk, (555) 000-1111 • Group SMS • Ann Lee, (555) 222-3333")).toEqual({
            title: "Ann Lee",
            detail: "Group • Front Desk • (555) 222-3333",
        });
        // A group without its name: from the state, or none
        expect(smsTitle(group, "(555) 000-1111 • Group SMS • (555) 222-3333")?.detail).toBe("Group • Front Desk");
        expect(smsTitle(ROOM, "Group SMS • (555) 222-3333")?.detail).toBe("Group SMS");
        expect(smsTitle(ROOM, "Ryan Lee, (555) 000-1111 • Direct SMS • (555) 222-3333")).toEqual({
            title: "(555) 222-3333",
            detail: "Direct SMS",
        });
        expect(smsTitle(ROOM, "(555) 000-1111 • Direct SMS • Ann Lee, (555) 222-3333")).toEqual({
            title: "Ann Lee",
            detail: "Direct • (555) 222-3333",
        });
        // The first names
        expect(smsTitle(ROOM, "Ann Lee • Direct SMS")).toEqual({ title: "Ann Lee", detail: "Direct • (555) 222-3333" });
        expect(smsTitle(group, "Front Desk • Group SMS • Ann Lee")).toEqual({
            title: "Ann Lee",
            detail: "Group • Front Desk • (555) 222-3333",
        });
        expect(smsTitle(ROOM, "(555) 222-3333")).toBeNull();
        expect(fromLabel(group)).toBe("the Front Desk number");
        expect(fromLabel(ROOM)).toBe("(555) 000-1111");
    });

    it("makes a note, with its label in both forms", () => {
        const html = { msgtype: "m.text", body: "hi", format: "org.matrix.custom.html", formatted_body: "<b>hi</b>" };
        expect(toNote(html)).toEqual({
            msgtype: "com.ringrx.sms.note",
            body: "Internal note: hi",
            format: "org.matrix.custom.html",
            formatted_body: "<strong>Internal note:</strong> <b>hi</b>",
        });
    });

    it("escapes a plain note, and keeps relations and mentions", () => {
        const rest = { "m.relates_to": { "m.in_reply_to": { event_id: "$x" } }, "m.mentions": { user_ids: ["@a:b"] } };
        expect(toNote({ msgtype: "m.text", body: "<b>a</b>\nb", ...rest })).toMatchObject({
            formatted_body: "<strong>Internal note:</strong> &#60;b&#62;a&#60;/b&#62;<br>b",
            ...rest,
        });
    });

    it("makes a text without formatting, as the customer gets it", () => {
        const content = { msgtype: "m.text", body: "**a**", format: "x", formatted_body: "<b>a</b>" };
        expect(toText(content)).toEqual({ msgtype: "m.text", body: "**a**" });
        expect(content.formatted_body).toBe("<b>a</b>");
    });

    describe("describeStatus", () => {
        const report = (status: string, ts: number, reason?: string): SmsReport => ({ status, ts, reason });
        const kind = (...reports: SmsReport[]): string | undefined => describeStatus(reports, 0, 0)?.kind;
        const text = (...reports: SmsReport[]): string | undefined => describeStatus(reports, 0, 0)?.text;

        it("uses the newest report", () => {
            expect(kind(report("delivered", 2), report("sent", 1))).toBe("delivered");
            expect(kind(report("unconfirmed", 2), report("delivered", 3), report("sent", 1))).toBe("delivered");
            // in the same millisecond, "sent" came first
            expect(kind(report("delivered", 1), report("sent", 1))).toBe("delivered");
            expect(kind(report("sent", 1), report("failed", 1, "late"))).toBe("failed");
        });

        it("says why a text was not sent", () => {
            expect(text(report("failed", 1, "opted_out"))).toBe("Not sent: the customer opted out of texts.");
            const refused = "Not delivered: the phone company refused it";
            expect(text(report("failed", 1, "4470"))).toBe(`${refused} (code 4470).`);
            expect(text(report("failed", 1, "constructor"))).toBe(`${refused} (code constructor).`);
            expect(text(report("failed", 1, "<img src=x>"))).toBe(`${refused}.`);
            expect(text(report("unconfirmed", 1, "no_report"))).toContain("Check before you send it again");
        });

        it("is pending only while the bridge can still send it", () => {
            expect(describeStatus([], 0, 60_000)).toEqual({ kind: "pending", text: "Sending…" });
            expect(describeStatus([], 0, 12 * 60_000)).toBeNull();
        });
    });
});
