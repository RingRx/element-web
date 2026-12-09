#!/usr/bin/env bash
#
# Copyright 2026 RingRx
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
#
# [ringrx] Install, test and package RingRx Chat for the web, from this checkout.
#
#   ringrx/build-web.sh install                     pnpm install (frozen lockfile)
#   ringrx/build-web.sh test-unit [vitest args]     web unit tests (vitest project "unit")
#   ringrx/build-web.sh test-types                  web type check (tsc)
#   ringrx/build-web.sh package <version> <out dir> build, and write <out dir>/element-<version>.tar.gz
#
# <version> names the build; the cookbook's packager uses <upstream version>-rrx.<UTC
# time>.<commit>, and the About screen links that commit. Needs Node (the major in
# .node-version) and pnpm (package.json devEngines) on the PATH. Testing is a separate
# step; package does not run the tests.
#
# The tarball has upstream's layout (element-<version>/, as apps/web/scripts/package.sh
# makes) plus config.ringrx.json, the environment-neutral config
# (apps/desktop/ringrx/release/config.json). The deployment adds its server keys to that
# and writes config.json; no config.json is shipped.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

usage() { sed -n '6,16p' "$0" >&2; exit 2; }

# The link-preview image (og:image) is baked in at build time and must be an absolute URL.
# Stacks have no fixed host name, so it is a RingRx company image.
OG_IMAGE_URL="${RIOT_OG_IMAGE_URL:-https://ringrx.com/wp-content/uploads/2022/10/RingRx-new-Favicon-512x-300x300.png}"

cmd="${1:-}"
[ -n "$cmd" ] || usage
shift

case "$cmd" in
install)
    echo "node $(node --version), pnpm $(pnpm --version)"
    pnpm install --frozen-lockfile
    ;;
test-unit)
    pnpm exec nx run element-web:test:unit:prepare
    cd apps/web
    exec pnpm exec vitest run --project unit "$@"
    ;;
test-types)
    pnpm exec nx run element-web:test:unit:prepare
    cd apps/web
    exec pnpm exec tsc --noEmit
    ;;
package)
    [ $# -eq 2 ] || usage
    VERSION="$1"
    [[ "$VERSION" =~ ^[0-9A-Za-z][0-9A-Za-z.+-]*$ ]] || { echo "Not a version: $VERSION" >&2; exit 2; }
    OUT="$(mkdir -p "$2" && cd "$2" && pwd)"
    (cd apps/web && VERSION="$VERSION" RIOT_OG_IMAGE_URL="$OG_IMAGE_URL" pnpm build)
    STAGE="$(mktemp -d)"
    trap 'rm -rf "$STAGE"' EXIT
    DIR="element-$VERSION"
    cp -r apps/web/webapp "$STAGE/$DIR"
    rm -f "$STAGE/$DIR/config.json"
    # As upstream's scripts/package.sh: the web client polls /version and reloads when it
    # differs from the version it was built with.
    printf '%s\n' "$VERSION" > "$STAGE/$DIR/version"
    cp apps/desktop/ringrx/release/config.json "$STAGE/$DIR/config.ringrx.json"
    tar --owner=0 --group=0 -czf "$OUT/$DIR.tar.gz" -C "$STAGE" "$DIR"
    echo "Packaged $OUT/$DIR.tar.gz"
    ;;
*)
    usage
    ;;
esac
