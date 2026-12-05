import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD, DATA_SCOPE, ID, LOCK, REGISTRY, TYPES } from "../scripts/constants.mjs";
import { checkActorKeycard, checkCredential } from "../scripts/authorization.mjs";
import { classificationStyle } from "../scripts/classifications.mjs";
import { compatibleDoors, watchDoorReferences } from "../scripts/references.mjs";
import { assignCard, cardLayouts, cards, credentialRecord, deleteCard, deleteCardLayout, deleteType, reconcileOwnership,
  registeredHierarchy, registerSettings, saveCard, saveCardDesign, saveCardLayout, saveType, setCardParent, typeDependencies, types } from "../scripts/store.mjs";
import { writeCatalog } from "../scripts/catalog-storage.mjs";
import { applyLayoutPreset, CARD_TEXT_LIMIT, cardDesign, cardFace, layoutPreset, readDesign } from "../scripts/card-design.mjs";

const gm = { id: "gm", isGM: true, active: true };
const player = { id: "player", isGM: false, active: true };
const actor = { id: "actor", flags: {}, testUserPermission: user => user === player };
const hooks = new Map();
const journal = new Map();
const packs = new Map();
const catalogEntries = [];
const stored = new Map([
  [TYPES, [{ id: "security" }, { id: "legacy-type", name: "Legacy", extra: "preserve" }]],
  ["cardLayouts", []],
  [REGISTRY, []]
]);
const scenes = [];
let nextId = 0;

globalThis.CONST = { WALL_DOOR_TYPES: { NONE: 0 }, DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, OBSERVER: 2 } };
globalThis.Hooks = { on: (name, fn) => hooks.set(name, fn) };
globalThis.foundry = { utils: { randomID: () => `record-${++nextId}` } };
globalThis.CompendiumCollection = { async createCompendium(data) {
  const pack = {
    ownership: data.ownership,
    async configure(options) { this.ownership = options.ownership; },
    async getDocuments() { return catalogEntries; }
  };
  packs.set(`world.${data.name}`, pack);
  return pack;
} };
globalThis.CONFIG = {
  Actor: { documentClass: { async updateDocuments(updates) {
    for (const update of updates) {
      game.actors.get(update._id).flags[DATA_SCOPE] = { wallet: structuredClone(update[`flags.${DATA_SCOPE}.wallet`]) };
    }
  } } },
  JournalEntry: { documentClass: {
    async create(data, { pack }) {
      assert.equal(pack, "world.holosuite-keycards");
      const doc = {
        flags: structuredClone(data.flags),
        async update(patch) {
          const records = patch[`flags.${DATA_SCOPE}.catalog.records`];
          if (JSON.stringify(this.flags[DATA_SCOPE].catalog.records) === JSON.stringify(records)) return;
          this.flags[DATA_SCOPE].catalog.records = structuredClone(records);
          return this;
        }
      };
      catalogEntries.push(doc);
      return doc;
    },
    async deleteDocuments(ids) { for (const id of ids) journal.delete(id); }
  } }
};
globalThis.game = {
  user: gm, users: Object.assign([gm, player], { activeGM: gm }), journal, packs,
  actors: new Map([[actor.id, actor]]), scenes: { contents: scenes },
  i18n: { localize: key => key, format: (key, data) => data.id ? `Door ${data.id}` : key },
  settings: { get: (_scope, key) => stored.get(key), async set(_scope, key, value) { stored.set(key, value); } }
};

const securityId = types().find(type => type.externalId === "security").id;
const wallet = () => actor.flags[DATA_SCOPE]?.wallet ?? [];

test("migrate registered journals to a single GM-only catalog and preserve card IDs", async () => {
  const legacy = { name: "Legacy badge", level: 2, typeId: securityId, actorIds: [actor.id] };
  const buildJournal = (id, pages) => ({ id, pages, flags: { [DATA_SCOPE]: { [CARD]: structuredClone(legacy) } },
    async unsetFlag(scope, flag) { delete this.flags[scope][flag]; } });
  journal.set("oldBadge", buildJournal("oldBadge", new Map()));
  const journalWithNotes = buildJournal("badgeWithNotes", new Map([["notes", {}]]));
  journal.set(journalWithNotes.id, journalWithNotes);
  stored.set(REGISTRY, ["oldBadge", journalWithNotes.id]);
  await reconcileOwnership();
  assert.equal(catalogEntries.length, 1);
  assert.equal(packs.get("world.holosuite-keycards").ownership.PLAYER, "NONE");
  assert.equal(journal.has("oldBadge"), false);
  assert.equal(journalWithNotes.pages.size, 1);
  assert.equal(journalWithNotes.flags[DATA_SCOPE][CARD], undefined);
  assert.deepEqual(stored.get(REGISTRY), []);
  assert.deepEqual(wallet().map(card => card.id), ["oldBadge", journalWithNotes.id]);
  assert.deepEqual(credentialRecord("oldBadge"), { ...legacy, id: "oldBadge" });
  const restricted = { acceptedTypeIds: [securityId], minimumClearance: 10 };
  wallet()[0].clearances = [[securityId, 10]];
  assert.equal(checkActorKeycard(player, actor.id, "oldBadge", restricted), "LowClearance");
  await deleteCard("oldBadge");
  await deleteCard(journalWithNotes.id);
  journal.delete(journalWithNotes.id);
});

test("normalize legacy classifications on read and preserve their identity and fields on edit", async () => {
  const legacy = types().find(type => type.id === "legacy-type");
  assert.deepEqual(legacy, { id: "legacy-type", externalId: "legacy-type", name: "Legacy", extra: "preserve", ...classificationStyle() });
  assert.equal(stored.get(TYPES)[1].accent, undefined);
  assert.deepEqual(classificationStyle("security", { accent: "red; color:#000", icon: "invalid" }),
    { accent: "#d8a344", icon: "fa-shield-halved" });
  const id = await saveType("", { name: "Orbital", accent: "#53ffaa", icon: "fa-flask" });
  assert.equal(await saveType(id, "Orbital Support"), id);
  assert.deepEqual(types().find(type => type.id === id), { id, externalId: "orbital", name: "Orbital Support",
    accent: "#53ffaa", icon: "fa-flask" });
  assert.equal(await saveType(legacy.id, { name: "Legacy Operations", accent: "#1177aa", icon: "fa-lock" }), legacy.id);
  assert.equal(stored.get(TYPES)[1].extra, "preserve");
});

test("seed built-in types with unique generated internal IDs and readable external IDs", () => {
  const defaults = new Map();
  game.settings.register = (_scope, key, config) => defaults.set(key, config.default);
  try { registerSettings(); }
  finally { delete game.settings.register; }
  const entries = defaults.get(TYPES);
  assert.deepEqual(entries.map(type => type.externalId), ["security", "engineering", "medical", "administration", "general"]);
  assert.equal(new Set(entries.map(type => type.id)).size, entries.length);
  assert.ok(entries.every(type => /^[a-zA-Z0-9]{16}$/.test(type.id) && type.id.toLowerCase() !== type.externalId));
  assert.equal(entries[0].id, securityId);
});

test("rename an external ID without changing a built-in type's references or style", async () => {
  const original = types().find(type => type.id === securityId);
  const cardId = await saveCard("", { name: "Checkpoint badge", typeId: securityId, level: 4 });
  const lock = { enabled: true, acceptedTypeIds: [securityId], minimumClearance: 4 };
  scenes.push({ walls: { contents: [{ door: 1, flags: { [DATA_SCOPE]: { [LOCK]: lock } } }] } });
  try {
    await assignCard(cardId, actor.id, true);
    await assert.rejects(saveType(securityId, { name: original.name, externalId: "LEGACY-TYPE" }), /DuplicateExternalID/);
    await assert.rejects(saveType(securityId, { name: original.name, externalId: "bad id" }), /InvalidExternalID/);
    await assert.rejects(saveType(securityId, { name: original.name, externalId: "" }), /InvalidExternalID/);
    assert.equal(await saveType(securityId, { name: original.name, externalId: " Patrol_01 " }), securityId);
    assert.deepEqual(types().find(type => type.id === securityId), { ...original, externalId: "patrol_01" });
    assert.equal(credentialRecord(cardId).typeId, securityId);
    assert.equal(wallet().find(card => card.id === cardId).typeId, securityId);
    assert.deepEqual(lock.acceptedTypeIds, [securityId]);
    assert.equal(checkActorKeycard(player, actor.id, cardId, lock), "Granted");
    assert.equal(typeDependencies(securityId).doors, 1);
    game.user = player;
    assert.throws(() => saveType(securityId, { name: original.name, externalId: "changed" }), /GMOnly/);
  } finally {
    game.user = gm;
    scenes.length = 0;
    await deleteCard(cardId);
    await saveType(securityId, original);
  }
});

test("return grouped compatible doors and invalidate the index for changes to walls and scenes", () => {
  const lock = { enabled: true, acceptedTypeIds: [securityId, "legacy-type", securityId], minimumClearance: 3 };
  const wall = (id, change, door = 1) => ({ id, door, flags: { [DATA_SCOPE]: { [LOCK]: { ...lock, ...change } } } });
  const main = { id: "orbit", name: "Orbital", walls: { contents: [
    wall("named", { label: "Access bridge" }), wall("abc321", { label: "" }),
    wall("above", { minimumClearance: 6 }), wall("off", { enabled: false }),
    wall("bad", { minimumClearance: "3" }), wall("ordinary", {}, 0)
  ] } };
  scenes.push(main, { id: "annex", name: "Annex", walls: { contents: [wall("supply", { label: "Supply" })] } });
  let events = 0;
  watchDoorReferences(() => events++);
  const card = { typeId: securityId, level: 3 };
  const knownType = id => id === card.typeId;
  const initial = compatibleDoors(card, knownType, "orbit");
  assert.equal(initial.count, 3);
  assert.deepEqual(initial.groups.map(group => [group.name, group.canLocate, group.doors.map(door => door.name)]),
    [["Annex", false, ["Supply"]], ["Orbital", true, ["Access bridge", "Door ABC321"]]]);
  assert.equal(compatibleDoors(card, () => false).count, 0);
  assert.equal(compatibleDoors({ ...card, level: 2 }, knownType).count, 0);
  hooks.get("updateWall")(null, { ds: 1 });
  assert.equal(events, 0);
  main.walls.contents.shift();
  hooks.get("deleteWall")();
  assert.equal(compatibleDoors(card, knownType).count, 2);
  main.name = "Renamed";
  hooks.get("updateScene")(main, { name: "Renamed" });
  assert.equal(compatibleDoors(card, knownType).groups[1].name, "Renamed");
  scenes.pop();
  hooks.get("deleteScene")();
  assert.equal(compatibleDoors(card, knownType).count, 1);
  main.walls.contents[0] = wall("abc321", { enabled: false });
  hooks.get("updateWall")(null, { flags: { [DATA_SCOPE]: { [LOCK]: { enabled: false } } } });
  assert.equal(compatibleDoors(card, knownType).count, 0);
  scenes.length = 0;
  hooks.get("deleteScene")();
});

test("inherit current access down a five-level branch with independent card assignments", async () => {
  const make = (name, typeId = securityId, level = 1) => saveCard("", { name, typeId, level });
  const root = await make("Root", securityId, 7);
  const child = await make("Child");
  const grandchild = await make("Grandchild");
  const fourth = await make("Fourth");
  const leaf = await make("Leaf", "legacy-type", 4);
  const extra = await make("Extra");
  try {
    await assignCard(root, actor.id, true);
    await assignCard(fourth, actor.id, true);
    await Promise.all([setCardParent(child, root), setCardParent(grandchild, child),
      setCardParent(fourth, grandchild), setCardParent(leaf, fourth)]);
    await assert.rejects(setCardParent(extra, leaf), /CardHierarchyLimit/);
    await assert.rejects(setCardParent(root, extra), /CardHierarchyLimit/);
    await assert.rejects(setCardParent(root, leaf), /CardHierarchyCycle/);
    await assert.rejects(setCardParent(root, root), /CardHierarchyCycle/);
    await assert.rejects(setCardParent(child, "missing"), /Unavailable/);

    const scan = (id, typeId, minimumClearance) => checkActorKeycard(player, actor.id, id, {
      acceptedTypeIds: [typeId], minimumClearance
    });
    assert.equal(scan(root, "legacy-type", 4), "Granted");
    assert.equal(scan(root, "legacy-type", 5), "LowClearance");
    assert.equal(scan(root, securityId, 7), "Granted");
    assert.equal(scan(fourth, securityId, 7), "LowClearance");
    assert.equal(scan(leaf, "legacy-type", 4), "Unassigned");

    const wall = { id: "dual", door: 1, flags: { [DATA_SCOPE]: { [LOCK]: {
      enabled: true, acceptedTypeIds: [securityId, "legacy-type"], minimumClearance: 4
    } } } };
    scenes.push({ id: "test-scene", name: "Test scene", walls: { contents: [wall] } });
    hooks.get("createWall")();
    const hierarchy = registeredHierarchy();
    assert.equal(compatibleDoors(hierarchy.byId.get(root), () => true, "test-scene", hierarchy).count, 1);

    await saveCard(leaf, { name: "Leaf", typeId: "legacy-type", level: 3 });
    assert.equal(scan(root, "legacy-type", 4), "LowClearance");
    const copy = await saveCard("", { ...cards().find(card => card.id === leaf), name: "Leaf copy" });
    assert.equal(registeredHierarchy().byId.get(copy).parentId, undefined);
    await deleteCard(copy);

    game.user = player;
    assert.deepEqual(cards(actor.id).map(card => card.id).sort(), [root, fourth].sort());
    assert.throws(() => setCardParent(leaf, null), /GMOnly/);
    game.user = gm;

    await setCardParent(leaf, extra);
    assert.equal(scan(root, "legacy-type", 3), "WrongType");
    await assignCard(extra, actor.id, true);
    assert.equal(scan(extra, "legacy-type", 3), "Granted");
    await setCardParent(leaf, null);
    assert.equal(scan(extra, "legacy-type", 3), "WrongType");
    await setCardParent(leaf, fourth);
    await deleteCard(grandchild);
    assert.equal(scan(root, "legacy-type", 3), "WrongType");
    assert.equal(scan(fourth, "legacy-type", 3), "Granted");
    assert.ok(registeredHierarchy().children.get(null).some(card => card.id === fourth));
  } finally {
    game.user = gm;
    for (const id of [root, child, grandchild, fourth, leaf, extra]) await deleteCard(id);
    scenes.length = 0;
    hooks.get("deleteScene")();
  }
});

test("keep credential edits and duplicates separate from assignments and enforce deletion dependencies", async () => {
  const typeId = "legacy-type";
  const id = await saveCard("", { name: "Legacy credential", typeId, level: 4, image: "icons/svg/anchor.svg" });
  await assignCard(id, actor.id, true);
  await assignCard(id, actor.id, true);
  assert.deepEqual(cards()[0].actorIds, [actor.id]);
  const draft = { ...cards()[0], name: "Legacy credential renamed", description: "Original image retained" };
  await saveCard(id, draft);
  const copy = await saveCard("", { ...draft, name: "Duplicate", image: `modules/${ID}/assets/reader.svg` });
  assert.deepEqual(cards().find(card => card.id === copy).actorIds, []);
  assert.equal(cards().find(card => card.id === copy).imagePath, `modules/${ID}/assets/reader.svg`);
  assert.equal(cards().find(card => card.id === id).image, "icons/svg/anchor.svg");
  assert.equal(typeDependencies(typeId).cards, 2);
  await assert.rejects(deleteType(typeId), /TypeInUse/);
  await deleteCard(copy);
  const lock = { acceptedTypeIds: [typeId], minimumClearance: 4, enabled: true };
  assert.equal(checkCredential(cards()[0], actor.id, lock), "Granted");

  game.user = player;
  try {
    assert.equal(cards(actor.id).length, 1);
    assert.throws(() => assignCard(id, actor.id, true), /GMOnly/);
  } finally { game.user = gm; }

  await assignCard(id, actor.id, false);
  assert.equal(checkCredential(cards()[0], actor.id, lock), "Unassigned");
  await assignCard(id, actor.id, true);
  await deleteCard(id);
  assert.equal(credentialRecord(id), undefined);
  assert.equal(journal.size, 0);
  assert.equal(catalogEntries.length, 1);
  assert.equal(cards().length, 0);

  scenes.push({ walls: { contents: [{ door: 1, flags: { [DATA_SCOPE]: { [LOCK]: lock } } }] } });
  assert.equal(typeDependencies(typeId).doors, 1);
  await assert.rejects(deleteType(typeId), /TypeInUse/);
  scenes.length = 0;

  game.modules = new Map([["holosuite-terminal", { active: true, api: { usesKeycardType: id => id === typeId } }]]);
  assert.ok(typeDependencies(typeId).terminal);
  await assert.rejects(deleteType(typeId), /TypeInUse/);
  game.modules.clear();
  stored.set("lockPresets", [{ id: "preset", name: "Legacy lock", typeId }]);
  await deleteType(typeId);
  stored.delete("lockPresets");
});

test("inventory-linked access follows current Item documents and restores manual assignments on unlink", async () => {
  const source = { documentName: "Item", uuid: "Item.accessBadge", name: "Access badge",
    _stats: { compendiumSource: "Compendium.test.items.Item.original" } };
  foundry.utils.fromUuid = async uuid => uuid === source.uuid ? source : undefined;
  actor.items = new Map();
  const manual = { name: "Inventory credential", typeId: securityId, level: 4 };
  const id = await saveCard("", manual);
  await assignCard(id, actor.id, true);
  const lock = { acceptedTypeIds: [securityId], minimumClearance: 4 };
  await assert.rejects(saveCard(id, { ...manual, itemUuid: "Actor.fake" }), /InvalidLinkedItem/);
  await saveCard(id, { ...manual, itemUuid: source.uuid });
  assert.deepEqual(cards()[0].actorIds, []);
  assert.equal(checkActorKeycard(player, actor.id, id, lock), "Unassigned");
  await assert.rejects(assignCard(id, actor.id, true), /InventoryManaged/);

  actor.items.set("unrelated", { uuid: "Actor.actor.Item.unrelated", name: source.name });
  assert.equal(checkActorKeycard(player, actor.id, id, lock), "Unassigned");
  actor.items.set("copy", { uuid: "Actor.actor.Item.copy", _stats: { compendiumSource: source.uuid } });
  actor.items.set("original", { uuid: "Actor.actor.Item.original", _stats: { compendiumSource: source._stats.compendiumSource } });
  await reconcileOwnership();
  assert.ok(wallet().some(card => card.id === id));
  assert.equal(cards(actor.id)[0].id, id);
  actor.items.delete("copy");
  assert.equal(checkActorKeycard(player, actor.id, id, lock), "Granted");
  actor.items.delete("original");
  assert.equal(checkActorKeycard(player, actor.id, id, lock), "Unassigned");
  await reconcileOwnership();
  assert.ok(!wallet().some(card => card.id === id));
  await saveCard(id, { ...manual, itemUuid: "" });
  assert.equal(checkActorKeycard(player, actor.id, id, lock), "Granted");
  await deleteCard(id);
});

test("center default and legacy-default card names while preserving saved custom placements", async () => {
  const values = { name: "Engineering Command Access", typeId: securityId, level: 3 };
  const id = await saveCard("", values);
  const nameLabel = () => cardFace(cards().find(card => card.id === id)).labels.find(label => label.key === "name");
  try {
    assert.equal(nameLabel().x, 160);
    assert.equal(nameLabel().anchor, "middle");
    await writeCatalog([{ ...credentialRecord(id), design: { name: { x: 94, y: 20 } } }]);
    assert.equal(nameLabel().x, 160);
    await saveCard(id, values);
    assert.equal(cards().find(card => card.id === id).design.name.x, 160);

    await saveCardDesign(id, "", { name: { x: 94, y: 20 } });
    await saveCard(id, values);
    assert.equal(nameLabel().x, 94);
  } finally {
    await deleteCard(id);
  }
});

test("saving an unchanged card preserves the catalog and player wallet", async () => {
  const values = { name: "Existing badge", typeId: securityId, level: 2 };
  const id = await saveCard("", values);
  try {
    await assignCard(id, actor.id, true);
    const records = structuredClone(cards());
    const assigned = structuredClone(wallet());
    await saveCard(id, values);
    assert.deepEqual(cards(), records);
    assert.deepEqual(wallet(), assigned);
    game.user = player;
    assert.ok(cards(actor.id).some(card => card.id === id));
  } finally {
    game.user = gm;
    await deleteCard(id);
  }
});

test("persist an artwork-only design while preserving credentials and player access", async () => {
  const values = { name: "Engineering", typeId: securityId, level: 3 };
  const id = await saveCard("", values);
  const findCard = () => cards(actor.id).find(card => card.id === id);
  await assignCard(id, actor.id, true);
  assert.ok(cardFace(findCard()).labels.filter(label => label.key !== "custom").every(label => label.shown));
  assert.equal(cardFace(findCard()).font, "keania-one");
  assert.equal(cardDesign({ font: "oxanium" }, { stored: true }).font, "keania-one");
  assert.equal(cardDesign({ font: "unrecognized" }).font, "keania-one");

  const design = {
    font: "foundry",
    name: { visible: false, x: 400, y: 14.7 },
    type: { visible: false, x: 0, y: 0 },
    level: { visible: false, x: 225, y: 159 }
  };
  await saveCardDesign(id, `modules/${DATA_SCOPE}/assets/reader.svg`, design);
  await saveCard(id, { ...values, description: "Service elevator" });
  const updated = findCard();
  assert.equal(updated.imagePath, `modules/${ID}/assets/reader.svg`);
  assert.deepEqual(updated.design.name, { visible: false, x: 320, y: 15, size: 19, anchor: "middle" });
  assert.deepEqual(updated.design.artwork, { x: 0, y: 0, width: 320, height: 196 });
  assert.deepEqual(updated.design, cardDesign(design));
  assert.ok(cardFace(updated).labels.every(label => !label.shown));
  assert.equal(cardFace(updated).font, "foundry");
  assert.equal(updated.typeId, values.typeId);
  assert.equal(updated.level, values.level);
  assert.deepEqual(updated.actorIds, [actor.id]);
  assert.ok(wallet().some(card => card.id === id));

  const copy = await saveCard("", { ...updated, name: "Backup", image: updated.imagePath });
  assert.deepEqual(cards().find(card => card.id === copy).design, updated.design);
  game.user = player;
  try {
    assert.equal(findCard().imagePath, `modules/${ID}/assets/reader.svg`);
    assert.throws(() => saveCardDesign(id, "", {}), /GMOnly/);
  } finally { game.user = gm; }
  await saveCardDesign(id, "", updated.design);
  assert.equal(findCard().imagePath, "");
  assert.deepEqual(findCard().design, updated.design);
  await deleteCard(copy);
  await deleteCard(id);
});

test("persist the profile picture independently of the card background and share its position with the wallet", async () => {
  const values = { name: "Personnel badge", typeId: securityId, level: 2 };
  const id = await saveCard("", values);
  const face = () => cardFace(cards(actor.id).find(card => card.id === id));
  const artwork = "worlds/test/badge.png";
  const profile = { image: "worlds/test/profile.webp", x: 310, y: -3 };
  try {
    await assignCard(id, actor.id, true);
    assert.equal(face().profile.image, "");
    await saveCardDesign(id, artwork, { profile });
    await saveCard(id, { ...values, description: "Updated badge" });
    const savedProfile = { ...profile, x: 256, y: 0, width: 64, height: 64 };
    assert.deepEqual(credentialRecord(id).design.profile, savedProfile);
    game.user = player;
    try {
      assert.deepEqual(face().profile, { ...savedProfile, maxX: 256, maxY: 132 });
      assert.equal(face().imagePath, artwork);
    } finally { game.user = gm; }
    await saveCardDesign(id, artwork, { profile: { ...savedProfile, image: "" } });
    assert.equal(face().profile.image, "");
    assert.equal(face().image, artwork);
    assert.equal(cardDesign({ profile: { image: "javascript:alert(1)" } }).profile.image, "");
  } finally { await deleteCard(id); }
});

test("reuse layouts across cards without copying artwork, portraits, or custom text", async () => {
  const source = {
    font: "ibm-plex-mono",
    name: { x: 65, y: 20, anchor: "start", size: 24, width: 140 },
    type: { x: 65, y: 52, anchor: "start" },
    level: { visible: false, anchor: "end" },
    profile: { image: "worlds/test/source.webp", x: 80, y: 60, width: 90, height: 100 },
    artwork: { x: 12, y: 10, width: 300, height: 185 },
    custom: { text: "Source text", x: 65, y: 130, anchor: "start", size: 18 },
    image: "worlds/test/source-artwork.webp"
  };
  const layoutId = await saveCardLayout("Personnel", source);
  const id = await saveCard("", { name: "Target card", typeId: securityId, level: 2 });
  try {
    const [preset] = cardLayouts();
    assert.equal(preset.id, layoutId);
    assert.equal(preset.design.profile.image, undefined);
    assert.equal(preset.design.custom.text, undefined);
    assert.equal(preset.design.image, undefined);
    const form = Object.assign(new EventTarget(), { elements: {
      image: { value: "worlds/test/target-artwork.webp" }, cardFont: { value: "" },
      profileImage: { value: "worlds/test/target.webp" },
      customText: { value: "Target text < & >" }
    } });
    for (const key of ["name", "type", "level", "custom"]) {
      for (const field of ["Visible", "X", "Y", "Anchor", "Size", "Width"]) form.elements[key + field] = {};
    }
    for (const key of ["artwork", "profile"]) {
      for (const field of ["X", "Y", "Width", "Height", "Contain"]) form.elements[key + field] = {};
    }
    let updated = false;
    form.addEventListener("input", () => { updated = true; });
    applyLayoutPreset(form, preset.design);
    assert.ok(updated);
    await assignCard(id, actor.id, true);
    await saveCardDesign(id, form.elements.image.value, readDesign(form));
    game.user = player;
    try {
      const card = cards(actor.id).find(card => card.id === id);
      const face = cardFace(card);
      assert.equal(card.typeId, securityId);
      assert.equal(card.level, 2);
      assert.equal(face.font, source.font);
      assert.equal(face.imagePath, "worlds/test/target-artwork.webp");
      assert.deepEqual(card.design.profile, { ...source.profile, image: "worlds/test/target.webp", contain: true });
      assert.deepEqual(card.design.artwork, { ...source.artwork, contain: true });
      const name = face.labels.find(label => label.key === "name");
      assert.deepEqual([name.size, name.width, name.fit], [24, 140, false]);
      assert.deepEqual(face.labels.slice(0, 2).map(label => [label.x, label.anchor]), [[65, "start"], [65, "start"]]);
      assert.equal(face.labels.find(label => label.key === "level").shown, false);
      const custom = face.labels.find(label => label.key === "custom");
      assert.deepEqual([custom.text, custom.anchor, custom.x, custom.y, custom.size, custom.width, custom.shown],
        ["Target text < & >", "start", 65, 130, 18, undefined, true]);
      assert.throws(() => saveCardLayout("Forbidden", source), /GMOnly/);
    } finally { game.user = gm; }
    assert.equal(await saveCardLayout("personnel", { ...source, font: "foundry" }), layoutId);
    assert.equal(cardLayouts().length, 1);
    assert.equal(cardLayouts()[0].design.font, "foundry");
    const custom = cardDesign({ custom: { text: `Line\n${"a".repeat(60)}`, anchor: "invalid" } }).custom;
    assert.equal(custom.text.length, CARD_TEXT_LIMIT);
    assert.ok(custom.text.startsWith("Line a"));
    assert.equal(custom.anchor, "middle");
  } finally {
    await deleteCard(id);
    await deleteCardLayout(layoutId);
  }
  assert.deepEqual(cardLayouts(), []);
});

test("keep the full image visible even when a resized frame returns to its default dimensions", () => {
  assert.equal(cardDesign().artwork.contain, undefined);
  assert.equal(cardDesign().profile.contain, undefined);
  const design = cardDesign({ artwork: { contain: true }, profile: { contain: true } });
  assert.deepEqual(design.artwork, { x: 0, y: 0, width: 320, height: 196, contain: true });
  assert.deepEqual(design.profile, { image: "", x: 18, y: 48, width: 64, height: 64, contain: true });
  assert.equal(layoutPreset(design).profile.contain, true);
});
