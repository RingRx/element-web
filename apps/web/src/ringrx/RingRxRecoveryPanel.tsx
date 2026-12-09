/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Settings → Encryption → Backup, when recovery key escrow is on (C54). Replaces the
 * stock RecoveryPanel, which tells users to keep their recovery key and offers to change it:
 * with escrow they never handle the key, so this panel says where it is instead.
 */

import React, { type JSX, useCallback, useEffect, useState } from "react";
import { Button, InlineSpinner } from "@vector-im/compound-web";
import KeyIcon from "@vector-im/compound-design-tokens/assets/web/icons/key";

import { SettingsSection } from "../components/views/settings/shared/SettingsSection";
import { SettingsHeader } from "../components/views/settings/SettingsHeader";
import { SettingsSubheader } from "../components/views/settings/SettingsSubheader";
import { useMatrixClientContext } from "../contexts/MatrixClientContext";
import { type EscrowStatus, escrowSettingUp, escrowStatus, onEscrowChange, protectNow } from "./escrow";

type PanelState = EscrowStatus | "loading" | "setting_up";

export function RingRxRecoveryPanel(): JSX.Element {
    const client = useMatrixClientContext();
    const [state, setState] = useState<PanelState>("loading");
    const [failed, setFailed] = useState(false);

    const refresh = useCallback((): void => {
        if (escrowSettingUp()) {
            setState("setting_up");
            return;
        }
        escrowStatus(client)
            .then(setState)
            .catch(() => setState("not_held"));
    }, [client]);

    useEffect(() => {
        refresh();
        return onEscrowChange(refresh);
    }, [refresh]);

    const onProtect = useCallback(async (): Promise<void> => {
        setFailed(false);
        const stored = await protectNow(client);
        if (!stored) setFailed(true);
        refresh();
    }, [client, refresh]);

    let subheading: JSX.Element;
    let content: JSX.Element | null = null;
    switch (state) {
        case "loading":
            subheading = <InlineSpinner />;
            break;
        case "setting_up":
            subheading = <span>Protecting your messages…</span>;
            content = <InlineSpinner />;
            break;
        case "held":
            subheading = (
                <SettingsSubheader
                    label="You won't need your recovery key to read your messages when you sign in on a new device."
                    state="success"
                    stateMessage="RingRx keeps your recovery key safe."
                />
            );
            break;
        case "not_held":
        case "no_recovery":
            subheading = (
                <SettingsSubheader
                    label="Until it is, you may lose your message history when you sign out."
                    state="error"
                    stateMessage={
                        state === "no_recovery"
                            ? "Your messages are not protected yet."
                            : "Your recovery key isn't stored with RingRx yet."
                    }
                />
            );
            content = (
                <>
                    <Button size="md" kind="primary" Icon={KeyIcon} onClick={onProtect}>
                        Protect my messages
                    </Button>
                    {failed && (
                        <span className="mx_SettingsSubheader_error">
                            That didn't work. Try again, or contact RingRx support.
                        </span>
                    )}
                </>
            );
            break;
    }

    return (
        <SettingsSection
            legacy={false}
            heading={<SettingsHeader hasRecommendedTag={state === "not_held" || state === "no_recovery"} label="Backup" />}
            subHeading={subheading}
            data-testid="ringrxRecoveryPanel"
        >
            {content}
        </SettingsSection>
    );
}
