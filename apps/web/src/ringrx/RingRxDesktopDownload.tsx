/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] "Get the desktop app" (see desktop.ts). Renders nothing unless the stack's
 * config.json offers a download, and never inside the desktop app or on a phone.
 *   variant "auth"   below the card on every sign-in screen (AuthPage)
 *   variant "menu"   in the gear menu, under "All settings" (QuickSettingsButton)
 *   variant "about"  in Settings → Help & About (RingRxAbout)
 */

import React, { type JSX } from "react";
import { Button } from "@vector-im/compound-web";
import DownloadIcon from "@vector-im/compound-design-tokens/assets/web/icons/download";

import SdkConfig from "../SdkConfig";
import { desktopDownload } from "./desktop";

export function RingRxDesktopDownload({
    variant,
    onClick,
}: {
    variant: "auth" | "menu" | "about";
    onClick?: () => void;
}): JSX.Element | null {
    const download = desktopDownload();
    if (!download) return null;
    const brand = SdkConfig.get().brand;

    const button = (
        <Button
            as="a"
            href={download.url}
            target="_blank"
            rel="noreferrer noopener"
            kind="primary"
            size={variant === "auth" ? "lg" : "sm"}
            Icon={DownloadIcon}
            onClick={onClick}
        >
            {download.label}
        </Button>
    );
    const others = download.otherUrl && (
        <a href={download.otherUrl} target="_blank" rel="noreferrer noopener">
            Other systems
        </a>
    );

    if (variant === "auth") {
        return (
            <div
                className="mx_RingRxDesktopDownload mx_RingRxDesktopDownload_auth"
                style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: "var(--cpd-space-2x)",
                    margin: "var(--cpd-space-6x) auto var(--cpd-space-4x)",
                    padding: "var(--cpd-space-4x) var(--cpd-space-6x)",
                    borderRadius: "var(--cpd-space-4x)",
                    background: "var(--cpd-color-bg-canvas-default)",
                    boxShadow: "0 2px 4px 0 rgb(0, 0, 0, 0.33)",
                    textAlign: "center",
                }}
            >
                <span style={{ font: "var(--cpd-font-body-lg-semibold)" }}>Get the {brand} desktop app</span>
                <span style={{ font: "var(--cpd-font-body-sm-regular)", color: "var(--cpd-color-text-secondary)" }}>
                    Notifications and sign-in that stay with you, outside the browser.
                </span>
                {button}
                {others && <span style={{ font: "var(--cpd-font-body-sm-regular)" }}>{others}</span>}
            </div>
        );
    }

    if (variant === "menu") {
        return (
            <div
                className="mx_RingRxDesktopDownload mx_RingRxDesktopDownload_menu"
                style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--cpd-space-1x)",
                    marginTop: "var(--cpd-space-3x)",
                }}
            >
                {button}
            </div>
        );
    }

    return (
        <div
            className="mx_RingRxDesktopDownload mx_RingRxDesktopDownload_about"
            style={{ display: "flex", alignItems: "center", gap: "var(--cpd-space-3x)", flexWrap: "wrap" }}
        >
            {button}
            {others}
        </div>
    );
}
