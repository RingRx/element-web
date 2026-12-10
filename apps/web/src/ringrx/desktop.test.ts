/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import { desktopDownload } from "./desktop";

const BUILDS = {
    available: true,
    url: "https://chat.example.com/download/",
    url_macos: "https://chat.example.com/download/RingRx%20Chat.dmg",
    url_win64: "https://chat.example.com/download/RingRx%20Chat%20Setup.exe",
    url_win64arm: "https://chat.example.com/download/arm64/RingRx%20Chat%20Setup.exe",
    url_linux: "https://chat.example.com/download/ringrx-chat.deb",
};

const WINDOWS = { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131" };
const MAC = { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) Safari/605" };
const LINUX = { platform: "Linux x86_64", userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/133" };

describe("ringrx desktop download", () => {
    it("offers the installer for the visitor's system, with the download page as the alternative", () => {
        expect(desktopDownload(BUILDS, WINDOWS, false)).toEqual({
            url: BUILDS.url_win64,
            label: "Download for Windows",
            otherUrl: BUILDS.url,
        });
        expect(desktopDownload(BUILDS, MAC, false)?.url).toBe(BUILDS.url_macos);
        expect(desktopDownload(BUILDS, MAC, false)?.label).toBe("Download for Mac");
        expect(desktopDownload(BUILDS, LINUX, false)?.url).toBe(BUILDS.url_linux);
    });

    it("offers the ARM installer on ARM Windows, else the x64 one", () => {
        const arm = { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; ARM64) Edge/131" };
        expect(desktopDownload(BUILDS, arm, false)?.url).toBe(BUILDS.url_win64arm);
        expect(desktopDownload({ ...BUILDS, url_win64arm: undefined }, arm, false)?.url).toBe(BUILDS.url_win64);
    });

    it("falls back to the download page without an installer for the system", () => {
        expect(desktopDownload({ available: true, url: BUILDS.url }, MAC, false)).toEqual({
            url: BUILDS.url,
            label: "Download the desktop app",
        });
    });

    it("shows nothing when off, without a URL, in the desktop app or on a phone", () => {
        expect(desktopDownload(undefined, WINDOWS, false)).toBeNull();
        expect(desktopDownload({ ...BUILDS, available: false }, WINDOWS, false)).toBeNull();
        expect(desktopDownload({ available: true }, MAC, false)).toBeNull();
        expect(desktopDownload(BUILDS, WINDOWS, true)).toBeNull();
        const iphone = { platform: "iPhone", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)" };
        const android = { platform: "Linux armv8l", userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)" };
        expect(desktopDownload(BUILDS, iphone, false)).toBeNull();
        expect(desktopDownload(BUILDS, android, false)).toBeNull();
    });
});
