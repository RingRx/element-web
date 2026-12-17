/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import { customerLabel, describeStatus, parseSmsRoom, prettyNumber, toNote, toText, type SmsReport } from "./protocol";

const GHOST = "@_sms_abc:rrx.test";
const ROOM = { remote: "+15552223333", ghost: GHOST, mms: false, optedOut: false };

describe("protocol", () => {
    it("reads the state of a room", () => {
        expect(parseSmsRoom({ remote: "+15552223333", ghost: GHOST, mms: false, opted_out: false })).toEqual(ROOM);
        expect(parseSmsRoom({ remote: "+15552223333", ghost: GHOST, mms: true, opted_out: true })).toEqual({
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
