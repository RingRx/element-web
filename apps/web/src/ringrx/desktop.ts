/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] "Get the desktop app": which installer to offer this visitor.
 *
 * Shown on every sign-in screen (AuthPage), in the gear menu (QuickSettingsButton) and in
 * Settings → Help & About (RingRxAbout). The links come from upstream's `desktop_builds` in
 * config.json, which the cookbook renders per stack (the installers are built per stack):
 *   {"available": true, "url": <download page>, "url_macos", "url_win64", "url_win64arm", "url_linux"}
 * Nothing shows unless `available` is true and there is a URL, nor inside the desktop app,
 * nor on a phone or tablet. The release config ships `available: false`.
 */

import SdkConfig from "../SdkConfig";

export interface DesktopDownload {
    /** The installer for this visitor's system, or the download page. */
    url: string;
    /** The button's text. */
    label: string;
    /** The download page, when the button links to an installer and the page is another URL. */
    otherUrl?: string;
}

interface DesktopBuilds {
    available?: boolean;
    url?: string;
    url_macos?: string;
    url_win64?: string;
    url_win64arm?: string;
    url_linux?: string;
}

interface Visitor {
    userAgent: string;
    platform?: string;
}

function isDesktopApp(): boolean {
    return typeof window !== "undefined" && !!(window as unknown as { electron?: unknown }).electron;
}

/** What to offer, or null when nothing should show. */
export function desktopDownload(
    builds: DesktopBuilds | undefined = (SdkConfig.get() as unknown as { desktop_builds?: DesktopBuilds })
        .desktop_builds,
    visitor: Visitor = navigator,
    inDesktopApp: boolean = isDesktopApp(),
): DesktopDownload | null {
    if (!builds?.available || inDesktopApp) return null;
    const ua = visitor.userAgent;
    const platform = `${visitor.platform ?? ""} ${ua}`;
    // iPadOS reports a Mac platform; a touch screen tells it apart.
    const touchMac = /Mac/.test(platform) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1;
    if (/iPhone|iPad|iPod|Android/i.test(ua) || touchMac) return null;

    let url: string | undefined;
    let system: string | undefined;
    if (/Win/.test(platform)) {
        url = /ARM64|aarch64/i.test(ua) ? (builds.url_win64arm ?? builds.url_win64) : builds.url_win64;
        system = "Windows";
    } else if (/Mac/.test(platform)) {
        url = builds.url_macos;
        system = "Mac";
    } else if (/Linux|X11/.test(platform)) {
        url = builds.url_linux;
        system = "Linux";
    }

    if (url && system) {
        return {
            url,
            label: `Download for ${system}`,
            otherUrl: builds.url && builds.url !== url ? builds.url : undefined,
        };
    }
    return builds.url ? { url: builds.url, label: "Download the desktop app" } : null;
}
