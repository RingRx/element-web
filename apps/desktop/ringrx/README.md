# RingRx Chat — desktop build configuration

Our build configuration for Element Desktop, in the same shape as upstream's
`element.io/release/`. Strategy: `ringrx_cookbook_deb/ringrx_matrix/CLIENT_FORK_STRATEGY.md`
(C55). Checklist: `CLIENT_BRANDING.md`.

**This repo holds no host or server names.** They are converge-time variables: Chef sets
them per stack (`matrix_attributes.server_name`, `matrix_domain`) and renders them into the
web client's `config.json` (`ringrx_matrix/templates/element/config.json.erb`). Desktop
takes them from that rendered file when it is packed, so Web and Desktop always agree.

## Files

- `release/build.json`: the identity, read by `electron-builder.ts` through
  `VARIANT_PATH`: `appId` `com.ringrx.chat`, `productName` "RingRx Chat", and the link
  scheme `com.ringrx.chat`. The same for every environment.
- `release/config.json`: the environment-neutral app config (brand, theme, logos, links,
  OAuth client metadata, calls). It must not set `default_server_config`,
  `default_server_name`, `default_hs_url` or `web_base_url`.
- `apply-env.mjs`: copies the environment keys from a Chef-rendered `config.json` onto
  `release/config.json`:

  | Key | Required | Rendered by Chef from |
  |---|---|---|
  | `default_server_config` | yes | `server_name`, `matrix_domain` |
  | `web_base_url` | yes | `matrix_domain` (MAS shows the logo from here) |
  | `room_directory` | no | `element_room_directory_servers` or `server_name` |
  | `enable_presence_by_hs_url` | no | `matrix_domain` |

  Every other key comes from `release/config.json`, so the template's older keys (Jitsi,
  Element Call URL, map style) never reach Desktop.

## Build

Build the web app from this repo; do **not** use `pnpm run fetch`, which downloads Element's
released bundle (stock Element) instead of ours. Same steps as upstream's
`.github/workflows/build_desktop_prepare.yaml` with a local web build. One installer per
stack; `<matrix_domain>` is that stack's web client host:

```
pnpm install --frozen-lockfile
pnpm --filter element-web build                 # -> apps/web/webapp
cd apps/desktop
rm -rf webapp && cp -r ../web/webapp webapp
node ringrx/apply-env.mjs ringrx/release/config.json \
    https://<matrix_domain>/config.json webapp/config.json
pnpm run asar-webapp                            # -> webapp.asar
VARIANT_PATH=ringrx/release/build.json pnpm run build   # -> dist/
```

The second argument can also be a file (for example the template rendered by Chef in CI).
The script stops if a required key is missing.

Never build with `element.io/release`: its `update_base_url` would replace our build with
Element's.

## Why the scheme and `oidc_metadata` belong together

Desktop logs in to MAS as a native OAuth client. MAS accepts a native redirect only if its
scheme is the reverse DNS of the `client_uri` host or of a subdomain of it. Stock Element
uses `io.element.desktop` with `client_uri` `https://element.io`. We use `com.ringrx.chat`
with `client_uri` `https://ringrx.com`, so MAS's consent screen shows RingRx Chat, its
logo (`web_base_url` + `vector-icons/1024.png`) and RingRx's terms. Change one only with
the other, or login fails at client registration. Both are company identity, not
environment names, so they stay in `release/`.

## Assets this config expects (the `[ringrx] assets` commit)

Under `apps/web/res/` (webpack copies `themes/**` and `vector-icons/**` into the bundle):

- `themes/ringrx/img/logos/ringrx-logo.png`: sign-in header logo
- `themes/ringrx/img/backgrounds/portal-bg.jpg`: sign-in background (check the stock
  photo licence: `CLIENT_BRANDING.md` open item 3)
- `themes/ringrx/fonts/rubik-latin-{300,400,500}.woff2`: from the portal
  (`ringrx_portal/v2/public/fonts/`); `rubik-latin-600.woff2` from `@fontsource/rubik`
  5.3.1 (SIL OFL 1.1), for Element's semibold headings and names
- `themes/ringrx/css/_ringrx.pcss`: the softphone v4 look that `config.json` cannot set (cards
  on a grey ground, the navy rail, 6 px corners, navy active filter chip, white-initial
  avatars, tinted bubbles). Imported by one `[ringrx]` line each in
  `themes/light-custom/css/light-custom.pcss` and `themes/dark-custom/css/dark-custom.pcss`, so
  it applies to the RingRx themes only. Its colours are the `ringrx-*` keys in the themes'
  `colors` above. It targets Compound by class-name prefix (`[class*="_chat-filter_"]`,
  `_avatar_`, `_button_`, `_line_`): check those at each Compound upgrade.
- `vector-icons/*.png`: the RingRx mark at each size (also the logo MAS shows)

## Web

The web build ships `release/config.json` as `config.ringrx.json` (`ringrx/build-web.sh
package`). At converge, Chef writes `config.json` from it plus the stack's server keys
(`ringrx_matrix/recipes/element_web.rb`): the same keys `apply-env.mjs` copies for
Desktop. So `release/config.json` is the one source for brand, theme, links and calls on
both clients. Web needs no `oidc_metadata`: its `client_uri` is its own origin.

## Testing and packaging

`ringrx/build-web.sh` (repo root) installs, tests (`test-unit`, `test-types`) and packages
the web build. The cookbook runs it as it runs the portal: a development Matrix node has a
checkout of the working branch (`/opt/element-web-src`; pull there), and

- `/opt/scripts/matrix-element-test.sh [-i]` runs the suites on the checkout (about 45
  minutes; `-i` installs dependencies first);
- `/opt/scripts/matrix-package-to-s3.sh` (the stack's one packaging script) packages the
  checkout as `element-<upstream>-rrx.<time>.<commit>.tar.gz` into development, unless that
  commit is there already; `-p` copies the newest development build to production. It runs
  no tests. Every node installs the newest package for its environment at converge.

No tags or version pins.

## Not done by config

- `element_call.use_exclusively` sends every call to Element Call, which needs a LiveKit
  transport advertised by the homeserver. Until one is configured, group calls do not
  start (the client logs a warning). Jitsi is not used.
- Hard-coded "Element" strings, the legacy `element://` handler, the mobile guide and links
  outside `config.json`: the `[ringrx] strings` and `[ringrx] links` commits.
