# HoloSuite Keycards

HoloSuite Keycards adds reusable Actor credentials and electronic locks to native Foundry doors. The HoloSuite Core launcher calls the app **HoloAccess**.

## Install and use

1. Copy the `holosuite-keycards` directory to Foundry's `Data/modules`, alongside HoloSuite Core. Enable both modules in the world. Existing worlds keep their card and lock data after enabling the renamed package.
2. Open **HoloAccess** in the launcher. In **Access Types**, use **New access type** to choose a name, accent color, and icon. Use the row actions to edit or delete existing types. The manager reports dependencies when a type is in use. In **Cards**, create a credential with an access type and clearance from 0 through 10. The **Usage** section lists assigned actors and doors the credential's type and clearance satisfy.
3. In **Assignments**, select a player-owned actor and use **Assign card** to search for and issue an existing card. Turn on **Include other Actors** to include any world actor. Each assigned card lists compatible doors by scene. **Revoke** in the card's actions menu removes that actor's assignment. Assignments apply to linked and unlinked tokens of the world actor. Editing a definition updates every wallet. Deleting it removes all assignments.
4. Open a door's regular wall sheet. Enable **HoloLock**, optionally enter a **Checkpoint name**, choose the accepted type and minimum clearance, then save. Enabling the lock sets the native door state to Locked. Disabling it leaves the selected native door state in place.
5. A player controls a nearby owned token and left-clicks the secured door's reader. Choose a card from the wallet, then select **Scan**. The reader shows the result as soon as the GM responds. Successful scans open the door and dismiss the wallet after brief feedback. **My Cards** opens the same wallet from HoloAccess.

## Inventory-linked cards and artwork

In **Card Designer**, select a saved card. Choose **Upload image** for custom artwork or **Browse** for an existing file. Drag the name, access type, and clearance labels into place or enter their X and Y coordinates. Uncheck any label to hide it, then choose **Save design**. Hiding a label only affects the card face.

The player wallet shows the top edge of each card. Hover over a card or focus it with Tab to slide it out. Click or tap to keep it open. Players with Foundry’s file upload permission can then use the upload icon on the card to choose personal artwork.

Drop a Foundry item onto the **Inventory item** field and save the card. Give the actor that item or a copy from the same source. The card appears while a matching item is in the world actor’s inventory. Removing the last copy revokes access for doors and Terminal. Unlinking the item restores the card’s previous manual assignments.

This uses Foundry’s embedded Item documents and source UUIDs across systems. It checks for item documents on world actors. System-specific quantity fields and inventories on unlinked tokens are outside this rule.

## Terminal login

If **HoloSuite Terminal** is active, use the same access types and cards for terminal login. In Terminal's **Configure → Authentication**, choose a **Required HoloAccess keycard type** and minimum clearance. Players must present a matching assigned card from the terminal's login screen.

## Lock presets

In a single door's wall sheet, set the access type, clearance, and relock preference, enter a preset name, and click **Save new preset**. Select a saved preset and click **Load preset** to copy its rules into the form, then save the wall. You can update a selected preset from the current form values or delete it. The active GM manages the shared preset library.

To secure multiple doors, open a door's wall sheet, select at least two doors on the Walls layer while the sheet is open, then choose a preset and click **Apply preset to selected doors**. If you already opened a multi-wall sheet, it uses that sheet's door selection. This applies and locks the doors immediately after confirmation. A preset copies its rules into each door, so later preset edits or deletion leave existing door settings in place. Checkpoint names belong to individual doors.

## Door operation

A secured door uses Foundry's native Locked state. Auto-relock sends a player close request to the GM and changes Open directly to Locked in one update. With auto-relock disabled, the regular Foundry control closes the door normally. A connected GM is needed for scans and the player's auto-relock action. The GM can right-click a secured door to unlock it, then left-click to open it. Alt-click an open door to close it without relocking, or set a state directly in the wall sheet.

Door interaction uses the documented, protected `DoorControl._onMouseDown` and `_getTexture` methods on Foundry 12 through 14. Foundry does not provide a public cancellable hook for the native locked-door click or a per-door control icon. The module uses libWrapper when already active and a delegating wrapper otherwise. Native controls continue to own position, visibility, rendering lifecycle, sounds, and wall updates. Native secret doors remain GM-only. Compatibility with third-party door or reach overrides depends on how those modules delegate their control methods.

## Storage and trust

Each credential and its Actor assignments live in a registered JournalEntry. The active GM handles edits so that simultaneous GMs do not overwrite the shared catalog. Registered IDs are kept in a GM-write world setting, which prevents player-created journals from becoming credentials. Actor owners receive Observer access to the applicable journal records, and the wallet also checks current Actor ownership. This avoids treating player-editable Actor flags as proof of assignment. Ownership is reconciled when the active GM connects and when relevant ownership changes arrive. Use the Card Manager to edit these records and permissions.

Foundry document ownership controls normal visibility and editing. It does not provide end-to-end confidentiality for data sent to clients. Foundry versions may distribute world document data or updates beyond what their interface displays. Credential names, descriptions, images, and assignment metadata should contain only game information. The access type catalog and door configuration are world metadata.

Scan and close requests use Foundry's User document update operation. The GM validates the server-attributed operation sender against the User document being updated. Client-supplied identity, clearance, type, and door state are never used to grant access. The active GM re-reads the scene, wall, token, Actor ownership, assignment, and card. Tokens must be visible (not hidden) and within approximately one grid space of the door from their footprint. A user's selection is a local UI state, so the GM checks the token's ownership and location rather than trusting a claimed selection. Recent request IDs are deduplicated and operations on the same wall are serialized. A world using custom permissions or modules that grant players direct wall editing can bypass native Foundry's locked-door protections.

## Checks

From the module directory, run `node --test tests/security.test.mjs`. The focused tests cover sender authentication, stale requests, clearance and type matching, token distance, v14 floor checks, missing targets, and serialized scans and relocking.

Browser smoke tests in Foundry 12.343, 13.351, and 14.369 exercised the native wall sheet, launcher, owned-Actor wallet, door control, denied and granted scans, and native opening and relocking. On v14, the tests also verified disabling HoloLock and rejecting a scan from a different floor.

The v1.1 workflow was also tested on all three builds. The checks covered saving and loading a preset, applying it to a mixed selection of doors and walls, displaying the checkpoint name and credential readiness, and scanning and relocking the named door.
