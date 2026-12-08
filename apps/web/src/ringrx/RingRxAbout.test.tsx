/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { describe, it, expect } from "vitest";
import React from "react";
import { render, screen } from "test-utils-rtl";

import { RingRxAbout, SOURCE_REPO_URL, sourceRef, sourceUrl } from "./RingRxAbout";

describe("RingRxAbout", () => {
    it("links a packaged build to its commit", () => {
        expect(sourceRef("1.12.36-rrx.202612081500.78bb134778e2")).toBe("78bb134778e2");
        expect(sourceRef("1.12.36-rrx.202612081500.78bb134778e2.dirty")).toBe("78bb134778e2");
        expect(sourceUrl("1.12.36-rrx.202612081500.78bb134778e2")).toBe(`${SOURCE_REPO_URL}/tree/78bb134778e2`);
    });

    it("links other builds to the repository", () => {
        for (const v of [null, "unknown", "1.12.36", "1.12.36-dev", "1.12.36-rrx.1"]) {
            expect(sourceRef(v)).toBeNull();
            expect(sourceUrl(v)).toBe(SOURCE_REPO_URL);
        }
    });

    it("shows the attribution, non-affiliation and source link", () => {
        render(<RingRxAbout appVersion="1.12.36-rrx.202612081500.78bb134778e2" />);
        expect(screen.getByText(/based on Element, open-source software by New Vector Ltd/)).toBeTruthy();
        expect(screen.getByText(/not affiliated with or endorsed by Element/)).toBeTruthy();
        expect(screen.getByText("Source code for this version").closest("a")?.getAttribute("href")).toBe(
            `${SOURCE_REPO_URL}/tree/78bb134778e2`,
        );
        expect(screen.getByText("LICENSE-AGPL-3.0").closest("a")?.getAttribute("href")).toBe(
            `${SOURCE_REPO_URL}/blob/78bb134778e2/LICENSE-AGPL-3.0`,
        );
    });
});
