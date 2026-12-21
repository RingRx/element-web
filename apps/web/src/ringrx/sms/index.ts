/*
Copyright 2026 RingRx

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * [ringrx] Text message (SMS) rooms: the module's only entry point. Nothing outside this folder
 * imports anything else from it (boundary.test.ts checks this), except ringrx/encryption, which uses
 * matrix.ts.
 *
 * A room with the state event com.ringrx.sms, set by the bot @ringrx-sms, is a conversation with
 * one phone number: an m.text in it goes to that phone. Design: sms-bridge.md; the contract is in
 * the README of ringrx_sms_bridge. On with "ringrx": {"sms": true} in config.json.
 *
 * The parts, each using only those above it:
 *
 *   protocol.ts   Event types, notes, numbers, statuses and their words. Plain TypeScript with no
 *                 imports, so another client can take it as it is.
 *   flag.ts       The config flag.
 *   mode.ts       The switch of each room: text or internal note.
 *   matrix.ts     The same in Matrix: rooms, reports, removing people, the bot's device. SDK only.
 *   guard.ts      The last check of everything that is sent to an SMS room.
 *   ui/           What is seen. React, and Element's components.
 *   init.ts       Starts the module.
 *
 * The hooks in upstream files, all of them. A change that needs another one adds it here, in
 * boundary.test.ts and in ringrx/CUSTOMIZATIONS.md:
 *
 *   1 Lifecycle.ts                      smsInit: the guard, and how messages are shown
 *   2 MessageComposer.tsx               the switch, the placeholder, the buttons
 *   3 RoomUploadViewModel.tsx           no files
 *   4 ForwardDialog.tsx                 SMS rooms are not in the list: it would go to the customer
 *   5 UserInfoAdminToolsContainer.tsx   "Remove from conversation"
 *   6 EventTileE2eViewModel.ts          the bot's device (through ringrx/encryption)
 *   7 RoomListItemViewModel.ts          the group or customer, and below it the kind; private names; Add to contacts
 *   8 RoomHeader.tsx                    the same, and the customer's avatar in a group SMS; private names
 *   9 RoomListView.tsx                  the customer's avatar and the group badge, in a group SMS
 *  10 RoomListHeaderViewModel.ts        "New text" in the + menu (with 11 and 12, Element's menu)
 *  11 RoomListHeaderView.tsx            (shared-components) the snapshot field and the action
 *  12 ComposeMenuView.tsx               (shared-components) the menu item
 *  13 UserInfoBasicOptionsView.tsx      the customer's profile: "Add to contacts" in place of "Send message"
 *  14 RoomListItemView.tsx              (shared-components) the snapshot field and action of "Add to contacts"
 *  15 RoomListItemMoreOptionsMenu.tsx   (shared-components) "Add to contacts" in a room's … and right-click menu
 *  17 useRoomCall.ts                    the call button of a text room: a meeting with the customer
 *
 * Unlike ringrx/ptt, the module is not loaded later: until the guard is there, a note could go out
 * as a text. With the flag off it does nothing.
 */

export { smsInit } from "./init";
export { canRemoveFromSms, isSmsRoom } from "./matrix";
export { explainNoFiles, smsPlaceholder, smsRefusesFiles, smsSendLabel } from "./ui/composer";
export { RingRxSmsBar, RingRxSmsButtons, useSmsComposer } from "./ui/RingRxSmsComposer";
export { RingRxSmsRemoveButton } from "./ui/RingRxSmsRemoveButton";
export { RingRxSmsHeaderDetail, smsListDetail, smsListName, useSmsNames } from "./ui/RingRxSmsTitle";
export { onSmsNamesChange } from "./names";
export { isSmsCustomer } from "./matrix";
export { smsEnabled } from "./flag";
export { openAddContact, openNewText } from "./ui/RingRxSmsDialogs";
export { RingRxSmsContactItem } from "./ui/RingRxSmsContactItem";
export { openSmsMeeting } from "./ui/RingRxSmsMeet";
export { smsNeedsContact } from "./names";
export { smsAvatarProps, smsListAvatar } from "./ui/RingRxSmsListAvatar";
