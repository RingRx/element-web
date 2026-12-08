/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Element's mobile guide sends phone browsers to Element's app stores. There is
 * no RingRx mobile app yet, so phones stay on the web client, and the guide page is not
 * built (webpack.config.ts). Imported by vector/index.ts, which loads before the rest of
 * the app: keep this file free of imports.
 */
export const MOBILE_GUIDE_ENABLED = false;
