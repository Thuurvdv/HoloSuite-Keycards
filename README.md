# HoloSuite Keycards

Give players keycards they can scan at locked doors in Foundry VTT. Supports Foundry v12–v14 and requires [HoloSuite Core](https://foundryvtt.com/packages/holosuite-core).

## Install

In Foundry Setup, open **Add-on Modules → Install Module** and paste the [Keycards manifest URL](https://github.com/Thuurvdv/HoloSuite-Keycards/releases/latest/download/module.json) into the **Manifest URL** field. Enable Keycards and HoloSuite Core in your world.

For a manual install, extract the release ZIP into `Data/modules` so the manifest is at `Data/modules/holosuite-keycards/module.json`.

## Set up a locked door

1. Open **Keycards** in the HoloSuite launcher. Under **Cards**, create a card with an access type and a clearance from 0 to 10. Add your own types under **Access types**.
2. In **Assignments**, select an actor and choose **Assign card**. To tie access to an item instead, drop it into the card’s **Inventory item** field. Access lasts as long as the world actor carries a matching item.
3. Edit the door’s wall. Select **Enable HoloLock**, set the accepted card type and minimum clearance, then save. Use **Automatically relock** to lock the door again when it closes.
4. To get in, control an owned token near the door, click the reader, and scan a card from the wallet. Scans require a connected GM.

## Make the cards your own

Use **Card Designer** to add artwork and a portrait, move or resize labels, and save layouts for other cards. In **Cards**, drag a card onto another card to make it a child. The parent inherits access from the cards below it. A branch can be up to five levels deep.

You can also use those access rules in HoloSuite Terminal and at checkout in HoloSuite Vending Machines.

## For module developers

The Keycards module API exposes `openCredentialPicker(actor, { acceptedTypeIds, minimumClearance }, { label })`. Get internal type IDs from `getAccessTypes()`. For a protected action, the GM-side handler should call `checkActorKeycard(user, actorId, cardId, requirements)` with the device’s stored requirements.

Run the tests with `node --test tests/*.test.mjs`.

## License

[GPL-3.0-or-later](LICENSE). The bundled fonts use the SIL Open Font License 1.1. Their notices are in [assets/fonts](assets/fonts/).
