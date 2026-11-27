import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD, ID, LOCK, PRESETS, REGISTRY, TYPES } from "../scripts/constants.mjs";
import { checkCredential } from "../scripts/authorization.mjs";
import { classificationStyle } from "../scripts/classifications.mjs";
import { compatibleDoors, watchDoorReferences } from "../scripts/references.mjs";
import { assignCard, cards, deleteCard, deleteType, saveCard, saveType, typeDependencies, types } from "../scripts/store.mjs";

const gm = { id: "gm", isGM: true, active: true };
const player = { id: "player", isGM: false, active: true };
const actor = { id: "actor", testUserPermission: user => user === player };
const hooks = new Map();
const journal = new Map();
const stored = new Map([
  [TYPES, [{ id: "security" }, { id: "legacy-type", name: "Legacy", extra: "preserve" }]],
  [REGISTRY, []],
  [PRESETS, []]
]);
const scenes = [];
let nextId = 0;

globalThis.CONST = { WALL_DOOR_TYPES: { NONE: 0 }, DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, OBSERVER: 2 } };
globalThis.Hooks = { on: (name, fn) => hooks.set(name, fn) };
globalThis.foundry = { utils: { randomID: () => `record-${++nextId}` } };
globalThis.CONFIG = { JournalEntry: { documentClass: { async create(data) {
  const id = foundry.utils.randomID();
  let card = structuredClone(data.flags[ID][CARD]);
  const doc = {
    id,
    ownership: data.ownership,
    getFlag: () => structuredClone(card),
    testUserPermission: user => user.isGM || doc.ownership[user.id] === CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
    async setFlag(_scope, _key, value) { card = structuredClone(value); },
    async update(patch) {
      card = { ...card, ...patch.flags[ID][CARD] };
      for (const [key, value] of Object.entries(patch.ownership)) {
        if (key.startsWith("-=")) delete doc.ownership[key.slice(2)];
        else doc.ownership[key] = value;
      }
    },
    async delete() { journal.delete(id); }
  };
  journal.set(id, doc);
  return doc;
} } } };
globalThis.game = {
  user: gm, users: Object.assign([gm, player], { activeGM: gm }), journal,
  actors: new Map([[actor.id, actor]]), scenes: { contents: scenes },
  i18n: { localize: key => key, format: (_key, data) => `Door ${data.id}` },
  settings: { get: (_scope, key) => stored.get(key), async set(_scope, key, value) { stored.set(key, value); } }
};

test("normalize legacy classifications on read and preserve their identity and fields on edit", async () => {
  const legacy = types().find(type => type.id === "legacy-type");
  assert.deepEqual(legacy, { id: "legacy-type", name: "Legacy", extra: "preserve", ...classificationStyle() });
  assert.equal(stored.get(TYPES)[1].accent, undefined);
  assert.deepEqual(classificationStyle("security", { accent: "red; color:#000", icon: "invalid" }),
    { accent: "#d8a344", icon: "fa-shield-halved" });
  const id = await saveType("", { name: "Orbital", accent: "#53ffaa", icon: "fa-flask" });
  assert.equal(await saveType(id, "Orbital Support"), id);
  assert.deepEqual(types().find(type => type.id === id), { id, name: "Orbital Support", accent: "#53ffaa", icon: "fa-flask" });
  assert.equal(await saveType(legacy.id, { name: "Legacy Operations", accent: "#1177aa", icon: "fa-lock" }), legacy.id);
  assert.equal(stored.get(TYPES)[1].extra, "preserve");
});

test("return grouped compatible doors and invalidate the index for changes to walls and scenes", () => {
  const lock = { enabled: true, acceptedTypeIds: ["security", "legacy-type", "security"], minimumClearance: 3 };
  const wall = (id, change, door = 1) => ({ id, door, getFlag: () => ({ ...lock, ...change }) });
  const main = { id: "orbit", name: "Orbital", walls: { contents: [
    wall("named", { label: "Access bridge" }), wall("abc321", { label: "" }),
    wall("above", { minimumClearance: 6 }), wall("off", { enabled: false }),
    wall("bad", { minimumClearance: "3" }), wall("ordinary", {}, 0)
  ] } };
  scenes.push(main, { id: "annex", name: "Annex", walls: { contents: [wall("supply", { label: "Supply" })] } });
  let events = 0;
  watchDoorReferences(() => events++);
  const card = { typeId: "security", level: 3 };
  const initial = compatibleDoors(card, true, "orbit");
  assert.equal(initial.count, 3);
  assert.deepEqual(initial.groups.map(group => [group.name, group.canLocate, group.doors.map(door => door.name)]),
    [["Annex", false, ["Supply"]], ["Orbital", true, ["Access bridge", "Door ABC321"]]]);
  assert.equal(compatibleDoors(card, false).count, 0);
  assert.equal(compatibleDoors({ ...card, level: 2 }, true).count, 0);
  hooks.get("updateWall")(null, { ds: 1 });
  assert.equal(events, 0);
  main.walls.contents.shift();
  hooks.get("deleteWall")();
  assert.equal(compatibleDoors(card, true).count, 2);
  main.name = "Renamed";
  hooks.get("updateScene")(main, { name: "Renamed" });
  assert.equal(compatibleDoors(card, true).groups[1].name, "Renamed");
  scenes.pop();
  hooks.get("deleteScene")();
  assert.equal(compatibleDoors(card, true).count, 1);
  main.walls.contents[0] = wall("abc321", { enabled: false });
  hooks.get("updateWall")(null, { flags: { [ID]: { [LOCK]: { enabled: false } } } });
  assert.equal(compatibleDoors(card, true).count, 0);
  scenes.length = 0;
  hooks.get("deleteScene")();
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
  assert.equal(journal.has(id), false);
  assert.equal(cards().length, 0);

  scenes.push({ walls: { contents: [{ door: 1, getFlag: () => lock }] } });
  assert.equal(typeDependencies(typeId).doors, 1);
  await assert.rejects(deleteType(typeId), /TypeInUse/);
  scenes.length = 0;

  stored.set(PRESETS, [{ id: "preset", name: "Legacy lock", typeId }]);
  assert.equal(typeDependencies(typeId).presets, 1);
  await assert.rejects(deleteType(typeId), /TypeInUse/);
  stored.set(PRESETS, []);

  game.modules = new Map([["holosuite-terminal", { active: true, api: { usesKeycardType: id => id === typeId } }]]);
  assert.ok(typeDependencies(typeId).terminal);
  await assert.rejects(deleteType(typeId), /TypeInUse/);
  game.modules.clear();
  await deleteType(typeId);
});
