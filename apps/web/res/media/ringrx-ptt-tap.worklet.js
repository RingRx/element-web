/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// [ringrx] Push-to-talk capture (src/ringrx/ptt/audio/capture.ts): passes each block of microphone
// samples to the page, which encodes them. A file of the app's own origin, because the page's
// Content-Security-Policy refuses a worklet from a blob: URL. Copied into webapp/media/ with the
// rest of res/media (webpack.config.ts), so no build change.
class RingRxPttTap extends AudioWorkletProcessor {
    process(inputs) {
        const ch = inputs[0] && inputs[0][0];
        if (ch) this.port.postMessage(ch.slice(0));
        return true;
    }
}
registerProcessor("ringrx-ptt-tap", RingRxPttTap);
