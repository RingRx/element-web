/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Settings → Help & About: the attribution, copyright and source-code notice.
 *
 * This is the only place the product names Element (CLIENT_BRANDING.md, "The only place
 * 'Element' appears"): plain text, no logo, with a non-affiliation statement, as Element's
 * trademark policy permits. The copyright holders and the licence are required by the
 * upstream licence. English only, like the rest of our text.
 */

import React, { type JSX } from "react";

import { SettingsSubsection, SettingsSubsectionText } from "../components/views/settings/shared/SettingsSubsection";
import ExternalLink from "../components/views/elements/ExternalLink";
import { RingRxDesktopDownload } from "./RingRxDesktopDownload";

/** Our public fork. The source offer must point at the exact commit that was shipped. */
export const SOURCE_REPO_URL = "https://github.com/RingRx/element-web";

/**
 * The licence we distribute under. Upstream offers AGPL-3.0 or GPL-3.0 (or a commercial
 * licence); which one we use is open (CLIENT_BRANDING.md open item 1). Change it here.
 */
export const LICENCE = {
    name: "GNU Affero General Public License v3.0 or GNU General Public License v3.0",
    files: ["LICENSE-AGPL-3.0", "LICENSE-GPL-3.0"],
};

const UPSTREAM_COPYRIGHT = [
    "© 2014–2017 OpenMarket Ltd",
    "© 2017 Vector Creations Ltd",
    "© 2017–2025 New Vector Ltd",
    "© 2026 Element Creations Ltd",
    "© The Matrix.org Foundation C.I.C.",
];

/**
 * The commit a version string names. A packaged build is `<upstream>-rrx.<time>.<commit>`,
 * with `.dirty` after it when it was packaged with uncommitted changes; anything else (a
 * local `-dev` build, "unknown") links to the default branch.
 */
export function sourceRef(appVersion: string | null): string | null {
    const match = appVersion?.match(/-rrx\.\d+\.([0-9a-f]{7,40})(?:\.dirty)?$/);
    return match ? match[1] : null;
}

export function sourceUrl(appVersion: string | null): string {
    const ref = sourceRef(appVersion);
    return ref ? `${SOURCE_REPO_URL}/tree/${ref}` : SOURCE_REPO_URL;
}

export function RingRxAbout({ appVersion }: { appVersion: string | null }): JSX.Element {
    const ref = sourceRef(appVersion) ?? "HEAD";
    return (
        <SettingsSubsection heading="About RingRx Chat" data-testid="ringrx-about">
            <RingRxDesktopDownload variant="about" />
            <SettingsSubsectionText>
                RingRx Chat is based on Element, open-source software by New Vector Ltd. RingRx Chat is
                made by RingRx and is not affiliated with or endorsed by Element.
            </SettingsSubsectionText>
            <SettingsSubsectionText>
                {UPSTREAM_COPYRIGHT.join(" · ")}
                <br />
                Modifications © 2026 RingRx
            </SettingsSubsectionText>
            <SettingsSubsectionText>
                Licensed under the {LICENCE.name}.
                <br />
                <ExternalLink href={sourceUrl(appVersion)}>Source code for this version</ExternalLink>
                {LICENCE.files.map((file) => (
                    <React.Fragment key={file}>
                        {" · "}
                        <ExternalLink href={`${SOURCE_REPO_URL}/blob/${ref}/${file}`}>{file}</ExternalLink>
                    </React.Fragment>
                ))}
                {" · "}
                <ExternalLink href={`${SOURCE_REPO_URL}/blob/${ref}/pnpm-lock.yaml`}>
                    Third-party components
                </ExternalLink>
            </SettingsSubsectionText>
        </SettingsSubsection>
    );
}
