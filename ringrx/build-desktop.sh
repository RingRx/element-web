#!/usr/bin/env bash
#
# Copyright 2026 RingRx
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
#
# [ringrx] Build the RingRx Chat desktop installers for one environment, from this checkout.
#
#   ringrx/build-desktop.sh install                                pnpm install (frozen lockfile)
#   ringrx/build-desktop.sh package <version> <out dir> <env config> [<name>]
#        build the web app, add <env config>'s server keys (a stack's rendered config.json:
#        a file or an https URL; apps/desktop/ringrx/apply-env.mjs), and write
#        <out dir>/<name>-<version>.tar.gz holding, under <name>-<version>/:
#          RingRx-Chat-Setup.exe     Windows x64 installer (NSIS, per user)
#          ringrx-chat_amd64.deb     Linux x64
#        <name> defaults to ringrx-chat-desktop; the cookbook passes
#        ringrx-chat-desktop-<server_name>, so stacks that share a bucket never mix builds.
#
# The installer has the environment's servers in it, so each environment gets its own build
# (the cookbook's matrix-package-to-s3.sh builds again for production; it never copies). The
# names are fixed: the cookbook serves them at https://<matrix_domain>/download/ and the web
# client's "Get the desktop app" links them (apps/web/src/ringrx/desktop.ts).
#
# Runs on Linux. The Windows installer needs Wine (electron-builder stamps the exe's icon and
# version with rcedit); the cookbook installs it on development nodes. Native modules are not
# rebuilt (they cannot be cross-built for Windows), so Seshat, the encrypted-room search
# index, is absent: the app runs without it (apps/desktop/src/seshat.ts), as the web client
# does. Nothing is signed yet: Windows shows a SmartScreen warning on first run. No macOS build
# (it needs a Mac).

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

usage() { sed -n '6,16p' "$0" >&2; exit 2; }

cmd="${1:-}"
[ -n "$cmd" ] || usage
shift

case "$cmd" in
install)
    echo "node $(node --version), pnpm $(pnpm --version)"
    pnpm install --frozen-lockfile
    ;;
package)
    [ $# -eq 3 ] || [ $# -eq 4 ] || usage
    VERSION="$1"
    [[ "$VERSION" =~ ^[0-9A-Za-z][0-9A-Za-z.+-]*$ ]] || { echo "Not a version: $VERSION" >&2; exit 2; }
    OUT="$(mkdir -p "$2" && cd "$2" && pwd)"
    ENV_CONFIG="$3"
    NAME="${4:-ringrx-chat-desktop}"
    [[ "$NAME" =~ ^[a-z0-9][a-z0-9.-]*$ ]] || { echo "Not a package name: $NAME" >&2; exit 2; }
    command -v wine >/dev/null || command -v wine64 >/dev/null || { echo "Wine is needed for the Windows installer." >&2; exit 3; }

    (cd apps/web && VERSION="$VERSION" pnpm build)

    cd apps/desktop
    rm -rf webapp webapp.asar dist
    cp -r ../web/webapp webapp
    printf '%s\n' "$VERSION" > webapp/version
    node ringrx/apply-env.mjs ringrx/release/config.json "$ENV_CONFIG" webapp/config.json
    pnpm run asar-webapp
    pnpm exec nx run element-desktop:build:ts
    pnpm exec nx run element-desktop:build:res

    export VARIANT_PATH=ringrx/release/build.json
    pnpm exec electron-builder --linux deb --x64 -c.npmRebuild=false --publish never
    pnpm exec electron-builder --win nsis --x64 -c.npmRebuild=false --publish never

    STAGE="$(mktemp -d)"
    trap 'rm -rf "$STAGE"' EXIT
    DIR="$NAME-$VERSION"
    mkdir -p "$STAGE/$DIR"
    shopt -s nullglob
    exe=(dist/*.exe)
    deb=(dist/*.deb)
    [ ${#exe[@]} -eq 1 ] || { echo "Expected one .exe in dist/, found ${#exe[@]}" >&2; exit 1; }
    [ ${#deb[@]} -eq 1 ] || { echo "Expected one .deb in dist/, found ${#deb[@]}" >&2; exit 1; }
    cp "${exe[0]}" "$STAGE/$DIR/RingRx-Chat-Setup.exe"
    cp "${deb[0]}" "$STAGE/$DIR/ringrx-chat_amd64.deb"
    printf '%s\n' "$VERSION" > "$STAGE/$DIR/version"
    (cd "$STAGE/$DIR" && sha256sum RingRx-Chat-Setup.exe ringrx-chat_amd64.deb > SHA256SUMS)
    tar --owner=0 --group=0 -czf "$OUT/$DIR.tar.gz" -C "$STAGE" "$DIR"
    rm -rf webapp webapp.asar
    echo "Packaged $OUT/$DIR.tar.gz"
    ;;
*)
    usage
    ;;
esac
