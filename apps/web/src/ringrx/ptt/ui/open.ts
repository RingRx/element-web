/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import RightPanelStore from "../../../stores/right-panel/RightPanelStore";
import { RightPanelPhases } from "../../../stores/right-panel/RightPanelStorePhases";

/** Opens the room's push-to-talk card in the right panel. */
export function openPttCard(): void {
    RightPanelStore.instance.pushCard({ phase: RightPanelPhases.RingRxPtt }, true);
}
