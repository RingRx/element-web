# RingRx Chat — desktop variants

Our build configuration for Element Desktop, in the same shape as upstream's
`element.io/release/`. Strategy: `ringrx_cookbook_deb/ringrx_matrix/CLIENT_FORK_STRATEGY.md`
(C55). Checklist: `CLIENT_BRANDING.md`.

| Variant | Server | Web client | Updates |
|---|---|---|---|
| `dev/` | `dev.ringrx.com` | `https://matrix.dev.ringrx.com/` | off (no `update_base_url` yet) |

Add a variant per environment (for example `production/`) when that stack exists. Never
build with `element.io/release`: its `update_base_url` would replace our build with
Element's.

## Files

- `build.json` — the identity, read by `electron-builder.ts` through `VARIANT_PATH`:
  `appId` `com.ringrx.chat`, `productName` "RingRx Chat", and the link scheme
  `com.ringrx.chat`.
- `config.json` — the app config, packed into `webapp.asar` with the web bundle.

## Build

Build the web app from this repo; do **not** use `pnpm run fetch`, which downloads Element's
released bundle (stock Element) instead of ours. Same steps as upstream's
`.github/workflows/build_desktop_prepare.yaml` with a local web build:

```
pnpm install --frozen-lockfile
pnpm --filter element-web build                 # -> apps/web/webapp
cd apps/desktop
rm -rf webapp && cp -r ../web/webapp webapp
cp ringrx/dev/config.json webapp/config.json
pnpm run asar-webapp                            # -> webapp.asar
VARIANT_PATH=ringrx/dev/build.json pnpm run build   # -> dist/
```

## Why the scheme and `oidc_metadata` belong together

Desktop logs in to MAS as a native OAuth client. MAS accepts a native redirect only if its
scheme is the reverse DNS of the `client_uri` host or of a subdomain of it. Stock Element
uses `io.element.desktop` with `client_uri` `https://element.io`. We use `com.ringrx.chat`
with `client_uri` `https://ringrx.com`, so MAS's consent screen shows RingRx Chat, its
logo (`web_base_url` + `vector-icons/1024.png`) and RingRx's terms. Change one only with
the other, or login fails at client registration.

## Assets this config expects (the `[ringrx] assets` commit)

Under `apps/web/res/` (webpack copies `themes/**` and `vector-icons/**` into the bundle):

- `themes/ringrx/img/logos/ringrx-logo.png` — sign-in header logo
- `themes/ringrx/img/backgrounds/portal-bg.jpg` — sign-in background (check the stock
  photo licence: `CLIENT_BRANDING.md` open item 3)
- `themes/ringrx/fonts/rubik-latin-{300,400,500}.woff2` — from the portal
  (`ringrx_portal/v2/public/fonts/`)
- `vector-icons/*.png` — the RingRx mark at each size (also the logo MAS shows)

## Web

Element Web reads `config.json` at runtime; the cookbook renders it per stack
(`ringrx_matrix/templates/element/config.json.erb`). Keep its branding, theme, links,
`element_call` and integrations keys equal to `dev/config.json`. Web needs no
`oidc_metadata`: its `client_uri` is its own origin.

## Not done by config

- `element_call.use_exclusively` sends every call to Element Call, which needs a LiveKit
  transport advertised by the homeserver. Until one is configured, group calls do not
  start (the client logs a warning). Jitsi is not used.
- Hard-coded "Element" strings, the legacy `element://` handler, the mobile guide and links
  outside `config.json`: the `[ringrx] strings` and `[ringrx] links` commits.
