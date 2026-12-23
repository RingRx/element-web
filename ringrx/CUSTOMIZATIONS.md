# RingRx Chat — customizations to Element

Everything this fork changes in upstream Element, so none of it is lost at the next upstream
upgrade. Keep this file current: **every change to an upstream file gets a row here in the
same commit.**

- **Upstream base:** `element-hq/element-web` **v1.12.36** (web and desktop, one monorepo).
- **Our branch:** `ringrx/v1.12.36` in `RingRx/element-web`.
- **Strategy and branding rules:** `ringrx_cookbook_deb/ringrx_matrix/CLIENT_FORK_STRATEGY.md`
  (C55) and `CLIENT_BRANDING.md`. Server side: `ENGINE_SPEC.md`.
- **Inventory as of:** 2026-12-10 (commit `6ffcdb3` "changing room naming conventions", plus
  the work marked *pending commit* below).

## Conventions

1. **Our code lives in our own folders:** `apps/web/src/ringrx/`, `apps/desktop/ringrx/`,
   `apps/web/res/themes/ringrx/`, `ringrx/`. Upstream files get **hooks only**: an import and
   one call, prop or JSX line, so a rebase conflict is small and obvious.
2. **Every hook is marked `[ringrx]`** in a comment on or next to the changed line.
   `git grep -n "\[ringrx\]"` lists them.
3. **Features are off unless `config.json` turns them on** (`"ringrx": {…}`). Without the
   flag, upstream behaviour and upstream's tests are unchanged.
4. **No host or server names in the repo.** Chef renders them per stack; the repo holds the
   environment-neutral config only (`apps/desktop/ringrx/release/config.json`).
5. **English only** for our text, like the rest of RingRx (no new i18n keys).
6. Upstream files keep their own line endings (several are CRLF in this checkout).

### Re-listing the changes

```
git fetch https://github.com/element-hq/element-web v1.12.36
git diff --ignore-cr-at-eol --stat FETCH_HEAD HEAD     # every file we changed or added
git grep -n "\[ringrx\]"                               # every hook in an upstream file
```

## Feature flags (`config.json`)

The environment-neutral config is `apps/desktop/ringrx/release/config.json`; the web build
ships it as `config.ringrx.json` and Chef merges in the server keys.

| Key | Effect |
|---|---|
| `"ringrx": {"escrow": true}` | Recovery key escrow (C54): no recovery-key prompts |
| `"ringrx": {"meet": true}` | Call buttons start RingRx Meet meetings |
| `"ringrx": {"todos": true}` | My to-dos (*pending commit*) |
| `"ringrx": {"sms": true}` | Text message (SMS) rooms (§11) |
| `"ringrx": {"trust_key_backup": true}` | No warning on messages whose key came from the key backup (§12) |
| `"ringrx": {"ptt": true}` | Push-to-talk (§13) (*pending commit*) |
| `setting_defaults`: `"Spaces.allRoomsInHome": true` | Home is "All chats": also the rooms that are in a Space, such as group texts and General (2026-12-17). A user can turn it off under Settings → Sidebar |
| `desktop_builds` | "Get the desktop app" (§10). The release config ships `available: false`; the cookbook turns it on for every stack |
| `brand` | "RingRx Chat" |
| `help_url`, `help_encryption_url` | Help links (see Help links) |
| `element_call.brand` | "RingRx Call" (label and widget name if Element Call is ever used) |
| `show_labs_settings: false`, `disable_guests: true` | Upstream keys, set for us |
| `oidc_metadata` | Desktop: `client_uri` `https://ringrx.com` with RingRx terms and privacy (see §2). The web client's is overridden per stack by the cookbook (`client_uri` = the chat host) |

---

## 1. Build and packaging

| File | Change |
|---|---|
| `ringrx/build-web.sh` (new) | `install`, `test-unit`, `test-types`, `package <version> <out>`: the web tarball in upstream's layout plus `config.ringrx.json`; writes `version`. Used by the cookbook's `matrix-package-to-s3.sh` |
| `ringrx/build-desktop.sh` (new) | `install`, `package <version> <out> <env config> [<name>]`: the desktop installers for one environment (Windows x64 NSIS `.exe` via Wine, Linux `.deb`), fixed names, in `<name>-<version>.tar.gz` (the cookbook names it `ringrx-chat-desktop-<server_name>`). Native modules not rebuilt (no Seshat search index); unsigned; no macOS. Used by `matrix-package-to-s3.sh` |
| `apps/web/webpack.config.ts` | Mobile guide entry, page and assets removed; the static error pages come from `src/ringrx/static/` |
| `apps/web/src/ringrx/static/unable-to-load.html`, `incompatible-browser.html` (new) | Branded copies of upstream's static error pages |

## 2. Desktop identity

| File | Change |
|---|---|
| `apps/desktop/ringrx/release/build.json` (new) | `appId` / scheme `com.ringrx.chat`, `productName` "RingRx Chat". Build with `VARIANT_PATH=ringrx/release/build.json`; never with `element.io/release` (its updater would replace us with Element) |
| `apps/desktop/ringrx/release/config.json` (new) | The environment-neutral app config (brand, theme, logos, links, OAuth metadata, calls, feature flags) |
| `apps/desktop/ringrx/apply-env.mjs` (new) | Copies the per-stack keys (`default_server_config`, `web_base_url`, …) from a Chef-rendered `config.json` onto the release config |
| `apps/desktop/ringrx/README.md` (new) | Desktop build steps; why the scheme and `client_uri` change together |
| `apps/desktop/src/config.ts` | Defaults when config is missing: brand "RingRx Chat", help URL `support.ringrx.com` |
| `apps/desktop/src/protocol.ts` | Legacy protocol `element` → `com.ringrx.chat`, so we never claim `element://` links |
| `apps/web/src/vector/platform/ElectronPlatform.tsx` | `defaultOAuthClientUri` `https://element.io` → `https://ringrx.com` (MAS requires the scheme to be the reverse DNS of `client_uri`) |
| `apps/desktop/build/icon.ico`, `icon.png`, `icon.icon/Assets/element.png`, `install-spinner.gif` | RingRx icons |

## 3. Branding and assets

| File | Change |
|---|---|
| `apps/web/res/themes/ringrx/` (new) | `img/logos/ringrx-logo.{png,svg}`, `img/backgrounds/portal-bg.jpg`, `fonts/rubik-latin-{300,400,500}.woff2` |
| `apps/web/res/vector-icons/*.png` (24 … 1024) | RingRx mark (also the logo MAS shows) |
| `apps/web/res/themes/element/img/logos/element-logo.svg`, `element-app-logo.png`, `opengraph.png`; `res/img/element-desktop-logo.svg`, `element-shiny.svg` | Replaced with RingRx artwork (same paths, so upstream references keep working) |
| `apps/web/src/vector/index.html` | `<title>`, `application-name`, `apple-mobile-web-app-title` "RingRx Chat"; `og:title`, `og:site_name`, `og:description`, `og:type` and `description` added, so link previews name RingRx Chat |
| `apps/web/res/manifest.json` | Name "RingRx Chat" / "RingRx", theme colour `#0364ff`, Element's app-store links removed |
| `apps/web/src/components/views/auth/AuthHeaderLogo.tsx` | `alt` from `brand` instead of "Element" |
| `apps/web/src/async-components/structures/ErrorView.tsx` | Same |
| `apps/web/src/ringrx/RingRxAbout.tsx` (+ test) (new) ← `HelpUserSettingsTab.tsx` | Settings → Help & About: attribution, copyright, licence and a link to the exact source commit. The only place the product names Element |

## 4. Text (`apps/web/src/i18n/strings/en_EN.json`)

**Wording rule: devices are signed in and signed out, never "removed".** Upstream renamed
signing out to "Remove this device"; we keep "sign out" everywhere a user sees it.

| Keys | Now |
|---|---|
| `action.sign_out`; `auth.logout_dialog.continue` / `description` / `skip_key_backup` / `check_recovery_key_title` / `setup_secure_backup_description` | "Sign out", "Continue to sign out", "Sign out anyway", "… before signing out", "If you sign out, …" |
| `auth.session_logged_out_title` / `_description` (shown when the session ends on the server, e.g. MAS idle timeout) | "Signed out" / "You've been signed out. Sign in again to continue." |
| `auth.reset_password.sign_out_other_devices` / `devices_logout_success` / `other_devices_logout_warning_1` | "Sign out other devices", "… have been signed out …", "Signing out your devices …" |
| `error.session_restore.clear_storage_button` / `clear_storage_description` / `description_3` | "Sign out", "Sign out and clear this device's encryption keys?", "… will sign you out …" |
| `error.storage_evicted_description_1` | "Sign out and sign in again" |
| `settings.encryption.confirm_key_storage_off_description` | "If you sign out of all your devices …" |
| `settings.sessions.*`: `sign_out`, `sign_out_all_other_sessions`, `sign_out_n_sessions`, `sign_out_confirm_description`, `confirm_sign_out*`, `best_security_note`, `device_unverified_description`, `inactive_sessions_explainer_2`, `inactive_sessions_list_description`, `verified_sessions_list_description`, `unverified_sessions_list_description` | "Sign out of this device", "Sign out all other devices (n)", "Sign out n devices", "Confirm signing out …", "… sign out any you don't recognise …" |
| `console_dev_note` | Points to Settings → Help & About for the source |
| `error.invalid_json`, `error.misconfigured` | "RingRx Chat" |
| `settings.voip.echo_cancellation_description`, `noise_suppression_description` | "group calls" instead of "Element Call" |

Left as upstream: `user_info.deactivate_confirm_description` (Synapse admins only; its test
matches wrapped JSX text).

Unit tests and snapshots updated for this wording: `LogoutDialog.test.tsx` (+ snapshot),
`UserProfileSettings.test.tsx`, `SessionManagerTab.test.tsx` (+ snapshot),
`ForgotPassword.test.tsx`, `MatrixChat.test.tsx.snap` (logo `alt`), and the snapshots of
`SessionRestoreErrorDialog`, `ConfirmKeyStorageOffDialog`, `CurrentDeviceSection`,
`DeviceDetails`, `DeviceVerificationStatusCard`, `SecurityRecommendations`, `deleteDevices`,
`FilteredDeviceList`. **Not updated:** upstream's Playwright end-to-end specs (`playwright/`)
still expect "Remove this device"; we do not run them.

## 5. Help links

`apps/web/src/ringrx/links.ts` (new): `helpUrl()` (`help_url`) and `encryptionHelpUrl()`
(`help_encryption_url`). Upstream hard-codes element.io anchors that config cannot reach;
these call sites use the functions instead:

`SetupEncryptionBody.tsx`, `LogoutDialog.tsx`, `UserIdentityWarning.tsx`,
`SetupEncryptionToast.tsx`, `NotificationSettings2.tsx`; and `SecurityRoomSettingsTab.tsx`
reads `help_encryption_url` directly (snapshot updated).

## 6. No mobile guide

`apps/web/src/ringrx/mobile.ts` (new): `MOBILE_GUIDE_ENABLED = false`, checked in
`apps/web/src/vector/index.ts`, so phones stay on the web client instead of being sent to
Element's app stores. The guide is not built (`webpack.config.ts`).

## 7. Recovery key escrow (C54) — `"ringrx": {"escrow": true}`

Every login is a new E2EE device and users do not keep recovery keys, so the client gives the
recovery key to the Engine and gets it back after each login: no prompts. Code:
`apps/web/src/ringrx/escrow.ts` (+ `escrow.test.ts`), `RingRxRecoveryPanel.tsx`.

| Upstream file | Hook |
|---|---|
| `components/structures/MatrixChat.tsx` | `unlockWithEscrow` after login: verify the device with the escrowed key |
| `device-listener/DeviceListenerCurrentDevice.ts` | `handleDeviceState`: set up recovery instead of the toast |
| `SecurityManager.ts` | `escrowedSecretStorageKey` (no prompt), `storeTypedKey` |
| `components/views/settings/encryption/ChangeRecoveryKeyBody.tsx` | `storeDefaultKey` after a key change |
| `components/views/dialogs/LogoutDialog.tsx` | `escrowHoldsKey`: a plain sign-out confirmation |
| `Lifecycle.ts` | `endSignInSession` before the Matrix logout: ends MAS browser sessions and expires the MAS cookie |
| `components/views/settings/tabs/user/EncryptionUserSettingsTab.tsx` | `RingRxRecoveryPanel` instead of the stock recovery panel |

Server side: Engine `PUT/GET /synapse/recovery_key`, `POST /synapse/logout`; HAProxy
`POST /ringrx/forget-session` on the MAS host (MAS #6053, "Session terminated").

## 8. Calls are RingRx Meet meetings — `"ringrx": {"meet": true}`

The call button starts a new one-time RingRx Meet meeting, opens it signed in, and posts a
card; Element Call, Jitsi and legacy calls never start. Code: `apps/web/src/ringrx/meet.ts`
(+ `meet.test.ts`), `RingRxMeetBody.tsx`. Design: `matrix-rtc-calls.md`.

| Upstream file | Hook |
|---|---|
| `hooks/room/useRoomCall.ts` | With `meetEnabled()`, one button that calls `startMeeting(room, spaceStore)`; also the Element Call label from `element_call.brand` |
| `components/views/messages/MessageEvent.tsx` | `com.ringrx.meet` → `RingRxMeetBody` (the card: name, dial-in, Join) |
| `models/Call.ts` | Element Call widget name from `element_call.brand` |

Meeting title: DM "`<caller> & <other>`", room "`<space> - <room>`"; the Engine adds
" huddle". Server side: Engine `POST /synapse/meet/start`, `POST /synapse/portal_handoff`,
`/auth/token` hand-off grant; portal `v2` `/joinme` signs in from `#handoff=`.

## 9. My to-dos — `"ringrx": {"todos": true}` (*pending commit*, 2026-12-10)

A private list of messages per user (room account data `com.ringrx.todo`, event IDs only);
checking one off removes it. Code: `apps/web/src/ringrx/todos.ts` (+ `todos.test.ts`),
`RingRxTodos.tsx`. Design: `private-todos.md`.

| Upstream file | Hook |
|---|---|
| `components/views/context_menus/MessageContextMenu.tsx` | `<RingRxTodoMenuOption>`: "Add to / Remove from my to-dos" |
| `stores/right-panel/RightPanelStorePhases.ts` | `RingRxTodos` phase |
| `stores/right-panel/RightPanelStore.ts` | `RingRxTodos` → back to room info |
| `components/structures/RightPanel.tsx` | Renders `RingRxTodosCard` |
| `components/views/right_panel/RoomSummaryCardView.tsx` | `<RingRxTodosMenuItem>`: "My to-dos (n)" |
| `components/views/spaces/SpacePanel.tsx` | `<RingRxTodosButton>`: the list across rooms |

## 10. Get the desktop app — `desktop_builds`

A conspicuous download button, shown only when the stack's `config.json` offers one
(`desktop_builds.available` and a `url`), never inside the desktop app or on a phone. It
offers the installer for the visitor's system (`url_macos`, `url_win64`, `url_win64arm`,
`url_linux`), with the download page (`url`) as "Other systems". Code:
`apps/web/src/ringrx/desktop.ts` (+ `desktop.test.ts`), `RingRxDesktopDownload.tsx`.

| File | Hook |
|---|---|
| `components/views/auth/AuthPage.tsx` | `<RingRxDesktopDownload variant="auth">` above the footer of every sign-in screen |
| `components/views/spaces/QuickSettingsButton.tsx` | `<RingRxDesktopDownload variant="menu">` under "All settings" in the gear menu |
| `apps/web/src/ringrx/RingRxAbout.tsx` (ours) | The button at the top of Settings → Help & About |

Server side, **on by default** (cookbook `ringrx_matrix`):
- **Build** (development node, `matrix-package-to-s3.sh`): `ringrx/build-desktop.sh` per
  environment, with that environment's `config.json` (development: the node's own stack;
  production: `matrix_attributes.element_desktop_config_urls['production']`), into
  `ringrx-packages/matrix-element-desktop/<environment>/ringrx-chat-desktop-<server_name>-<version>.tar.gz`
  (named for the stack, from that `config.json`: stacks may share the bucket). `-p` builds production again from
  the tested commit, never copies. `-b` (fresh checkout at converge) skips it. 5 builds kept.
- **Install** (every node, `matrix-deploy-component.sh desktop`, run by `element_web`): the
  newest build named for the node's own `server_name`, into `<element_dir>/desktop/current`, served at `https://<matrix_domain>/download/` (nginx lists
  the folder, uncached). No build yet is not an error.
- **Offer** (`element_web` writes `desktop_builds` into `config.json` after the install):
  on whenever an installer is there, each system's link only when its file is there.
  Fixed names: `RingRx-Chat-Setup.exe`, `ringrx-chat_amd64.deb` (built), `RingRx-Chat-Setup-arm64.exe`,
  `RingRx-Chat.dmg` (not built yet). `matrix_attributes.element_desktop_builds` overrides per
  stack (e.g. `{"available": false}`). Desktop's `apply-env.mjs` does not copy the key.

## 11. Text message (SMS) rooms — `"ringrx": {"sms": true}` (`75cd990`, 2026-12-17)

A room that the bot `@ringrx-sms` marked with the state `com.ringrx.sms` is a conversation with a
phone number: what is typed there is sent as a text. The composer has a switch between a text and
an internal note, each text shows its delivery status, and a colleague can be removed (through the
bot). Design: `sms-bridge.md`, `sms-bridge-service.md` §13; the contract is in the README of
`ringrx_sms_bridge`.

**One module: `apps/web/src/ringrx/sms/`**, the rule for our features since the PTT plan
(`ptt-implementation-plan.md` §4). `index.ts` is the only entry point and lists the parts and the
hooks. `protocol.ts` has no imports and `matrix.ts` needs only the SDK, so another client can take
them. `boundary.test.ts` fails when something else reaches into the module, or a hook is added
without listing it.

| # | Upstream file | Hook |
|---|---|---|
| 1 | `Lifecycle.ts` | `smsInit`: the guard on everything that is sent, and (with Element's own `registerMessageRenderer`) how notes and statuses are shown; no Edit |
| 2 | `components/views/rooms/MessageComposer.tsx` | The switch, the placeholder, the send button's label, and our own buttons |
| 3 | `viewmodels/room/RoomUploadViewModel.tsx` | No files by button, drop or paste |
| 4 | `components/views/dialogs/ForwardDialog.tsx` | SMS rooms are not in the list: a forwarded message would go to the customer |
| 5 | `components/views/right_panel/user_info/UserInfoAdminToolsContainer.tsx` | "Remove from conversation" |
| 6 | `viewmodels/room/timeline/event-tile/EventTileE2eViewModel.ts` | `shieldToShow` (§12): accepts the bot's device for the customer |
| 7 | `viewmodels/room-list/RoomListItemViewModel.ts` | `smsListName`, `smsListDetail`: two lines in the room list, as in the softphone; drawn again when private names change; `canAddContact` and `onAddContact` |
| 8 | `components/views/rooms/RoomHeader/RoomHeader.tsx` | The same two lines in the room header, and the customer's avatar in a group SMS; private names |
| 9 | `components/views/rooms/RoomListPanel/RoomListView.tsx` | The customer's avatar and the group badge in the room list, in a group SMS |
| 10 | `viewmodels/room-list/RoomListHeaderViewModel.ts` | "New text" in the room list's + menu: `canStartText` and `startText` |
| 11 | `packages/shared-components/.../RoomListHeaderView.tsx` | The two optional fields of hook 10 in the view's types |
| 12 | `packages/shared-components/.../menu/ComposeMenuView.tsx` | The menu item "New text" |
| 13 | `components/views/right_panel/user_info/UserInfoBasicOptionsView.tsx` | The customer's profile: "Add to contacts" in place of "Send message" (a chat with the stand-in user would reach nobody) |
| 14 | `packages/shared-components/.../RoomListItemView/RoomListItemView.tsx` | The optional `canAddContact` and `onAddContact` of hook 7 in the view's types |
| 15 | `packages/shared-components/.../RoomListItemView/RoomListItemMoreOptionsMenu.tsx` | "Add to contacts" in a room's "…" menu and its right-click menu |
| 16 | `components/viewmodels/right_panel/user_info/UserInfoHeaderVerificationViewModel.ts` | A fix, not a hook: a user with no device (the customer) showed a spinner forever in the profile |
| 17 | `hooks/room/useRoomCall.ts` | In a text room, the call button starts a meeting with the customer (`openSmsMeeting`); elsewhere a huddle, as before |

Hooks 11, 12, 14 and 15 are in Element's shared components and do not import the module (it is in
`apps/web`), and 16 imports nothing, so `boundary.test.ts` cannot see them: check them by hand at
each upgrade.

The bridge names the rooms with both parties, for the archive: `<owner>, <number> • Direct SMS •
<customer>, <number>` or `<group>, <number> • Group SMS • <customer>, <number>`. Hooks 7 and 8 show
that as a title and a line below it. Everywhere else (search, notifications, room info, the archive)
the whole name is shown. Limit: a screen reader hears only the title in the room list.

**New text, contacts, private names** (2026-12-17): `engine.ts` calls the Engine's
`/synapse/sms/numbers`, `/sms/start`, `/sms/contacts/list`, `/sms/contacts/lookup` and
`/sms/contacts` with the Matrix token, as huddles do. "New text" opens a conversation from the
user's own number or a group's, and sends nothing. "Add to contacts" (in the bar above the composer,
when the customer has no name) saves a private or shared contact. The same item is in the room's "…" menu and in the
customer's profile (2026-12-18).

**A meeting with the customer** (2026-12-21, `sms-bridge.md` #17): in a text room the call button
asks "Start a video meeting with <customer> and text them the link?". On Start, `ringrx/meet.ts`
asks the Engine for a meeting with `guest: true` (open to guests and locked: the customer waits in
the lobby), opens it for the caller as host, posts the card (staff link only), then sends
"Join our video meeting: <guest link>" as a text. The send guard lets exactly that text through
once even when the switch is on note (`allowTextOnce`), never after STOP; after STOP the button
explains and starts nothing. `names.ts` keeps the user's private
names in memory only; they replace the number or the shared name in the list, the header and the
composer, never a name that people gave the room, and are never written to a room. The sender's name
on the messages stays the shared one.

**At each upgrade:**
- `client.sendEvent` must still be what every way to send goes through (`guard.ts`). If not, an
  internal note could go to the customer.
- Nothing slow may stand between Enter and `sendMessage` in `SendMessageComposer` (`guard.ts`).
- Run `pnpm exec vitest run --project unit src/ringrx/sms src/ringrx/encryption`.

`MMS_LAUNCH` marks what changes when pictures are launched.

## 12. Which encryption warnings show — `"ringrx": {"trust_key_backup": true}` (`75cd990`, 2026-12-17)

"The authenticity of this encrypted message can't be guaranteed on this device." is not shown for
keys that came from the key backup. Every sign-in is a new device (C50), so it would stand on nearly
all history. All other warnings stay. What it gives up is in `apps/web/src/ringrx/encryption/index.ts`.
Hook 6 of §11.

## 13. Push-to-talk — `"ringrx": {"ptt": true}` (*pending commit*, 2026-12-22)

Rooms get a push-to-talk channel, as a radio: hold the talk button and everyone in the room's channel
hears it at once; each transmission is also posted in the room as an encrypted voice message (by
`@ringrx`), so nothing is missed. Who is in is room state, public to the room; room moderators can
cut, mute and remove people; a stuck microphone is muted by the service and the speaker can lift it.
Design: `mumble-ptt.md`, `ptt-implementation-plan.md` (W5). The server and the wire protocol are in
`RingRx/ringrx_matrix_services`, folder `ptt-server/` (`proto/SPEC.md`).

**One module: `apps/web/src/ringrx/ptt/`.** `index.ts` is the only entry point and lists the parts and
the hooks; with the flag off only `index.ts` and `flag.ts` load (the rest is a dynamic import).
`protocol/` has no imports, and is checked against the server's conformance traces
(`protocol/testdata/`, copied from the server repo; `SOURCE.md` says from where). `boundary.test.ts`
fails when something else reaches into the module, a part uses a part below it, or a hook is added
without listing it.

| # | Upstream file | Hook |
|---|---|---|
| 1 | `Lifecycle.ts` | `pttInit`: starts the module for the signed-in client |
| 2 | `components/views/right_panel/RoomSummaryCardView.tsx` | "Push-to-talk" in room info (`RingRxPttMenuItem`), with flag on |
| 3 | `components/structures/RightPanel.tsx` | The room's push-to-talk card (`RingRxPttCard`) |
| 4 | `stores/right-panel/RightPanelStorePhases.ts` | The card's phase `RingRxPtt` |
| 5 | `stores/right-panel/RightPanelStore.ts` | Its way back to room info |

Through Element's module API, so no patch: the talk button in the room header
(`extras.addRoomHeaderButtonCallback`), the push-to-talk console in the space panel
(`extras.setSpacePanelItem`), and the line above each recording (`registerMessageRenderer`). The
room settings are in the card, not a settings tab. The participation and settings state events are
hidden in the timeline as every unknown state event is.

What it uses from the browser, with no new packages: WebTransport (WebSocket as the fallback),
AudioWorklet, WebCodecs Opus. That is RingRx Chat for desktop and Chromium browsers; Safari and
Firefox show "This browser cannot do push-to-talk". Hands-free (Shift+click) ends a transmission
when the speaker stops talking, by an energy VAD written in the module.

Server side: only the PTT service (`ringrx_matrix::ptt`). PTT lives entirely in the Matrix client: it
signs in with a Matrix OpenID token from its own homeserver (`getOpenIdToken`), which the service
checks with Synapse, and connects to `wss://<matrix host>/_ringrx/ptt/v1/ws` (`connect.ts`). No
Engine call. On a stack without the service, the talk button says that push-to-talk is
connecting, only in rooms where someone turned it on.

**The capture worklet** is a file of our own, `apps/web/res/media/ringrx-ptt-tap.worklet.js`, which
the existing `media/**` copy puts in `webapp/media/` (no build change). It must come from the app's
origin: the page's Content-Security-Policy (`script-src 'self'`) refuses a worklet from a `blob:`
URL, which is how v1 first loaded it.

**Keys and the desktop shell (W6).** Bindings are kept on the machine (local storage), set in the
push-to-talk console: talk (selected room), talk straight into a room (a voice target: the selection
does not change), select a room, stop. Keys need Ctrl, Alt or Super, or F13–F24, so typing never
transmits. In the window a talk key is held. In RingRx Chat for desktop, with another app in front,
the same keys are global through Electron's `globalShortcut`, which reports only presses: a talk key
is then a tap, which the VAD ends (or a second tap, or `vad_max_s`). A held key with no speech for
10 s ends too (a lost release). The desktop forces a release when the screen locks or the machine
sleeps, and shows an always-on-top on-air overlay. Holding a global key (a native keyboard hook) is
v2 (`ptt-desktop-hotkeys.md` open question 5). Code: `apps/web/src/ringrx/ptt/desktop/` and
`apps/desktop/src/ringrx/ptt.ts` (+ `ptt.test.ts`).

| # | Upstream file (desktop) | Hook |
|---|---|---|
| 6 | `apps/desktop/src/electron-main.ts` | `import "./ringrx/ptt.js"`: global keys, forced release, overlay |
| 7 | `apps/desktop/src/preload.cts` | The channels `ringrx-ptt` and `ringrx-ptt-event` in Element's IPC allow-list (a sandboxed preload cannot load our files) |

**At each upgrade:** run `pnpm exec vitest run --project unit src/ringrx/ptt` (web) and
`pnpm exec vitest run src/ringrx` (desktop); check that the module API still has the three
extension points above (`packages/module-api`).

**Tests against the real server:** `transport/interop.test.ts` runs when `PTT_DEV_SERVER` names a
development build of the edge that issues tokens at `/token`; it is skipped otherwise.

---

## Upgrading to a new upstream version

1. Branch `ringrx/<new version>` from upstream's tag.
2. Copy our folders unchanged: `ringrx/`, `apps/web/src/ringrx/` (with `ptt/`), `apps/desktop/ringrx/`,
   `apps/web/res/themes/ringrx/`, and the replaced assets (§2, §3).
3. Re-apply each upstream hook from the tables above (or cherry-pick and resolve). Where
   upstream moved code, put the hook at the equivalent place and update the row.
4. Re-apply §4 text, §5 links, §6 webpack and the snapshot/test updates.
5. Check: `git grep -n "\[ringrx\]"` matches the tables; `ringrx/build-web.sh test-types`;
   the RingRx tests (`escrow`, `meet`, `todos`, `sms/`, `encryption/`, `ptt/`, `RingRxAbout`) and the upstream tests listed
   in §4 — targeted runs, not the whole suite. Re-check §4's wording rule against upstream's
   new strings (`grep -i "remov" src/i18n/strings/en_EN.json`).
6. Update the base version and inventory date at the top of this file.
