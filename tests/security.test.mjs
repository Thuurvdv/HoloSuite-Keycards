import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CARD, DATA_SCOPE, ID, LOCK, lockOf, PRESETS, REQUEST, REGISTRY, template, TYPES } from "../scripts/constants.mjs";
import { authorize, checkActorKeycard, checkCredential, tokenEligible, withinReach } from "../scripts/authorization.mjs";
import { applyPreset, deletePreset, presets, savePreset } from "../scripts/store.mjs";
import { authenticatedRequest, serializeWall } from "../scripts/transport.mjs";

const id = char => char.repeat(16);
const gm = { id: id("g"), active: true, isGM: true };
const user = { id: id("u"), active: true, viewedScene: id("s"), can: () => true };
const lock = { enabled: true, autoRelock: true, acceptedTypeIds: ["engineering"], minimumClearance: 4 };
const actor = { testUserPermission: requester => requester.id === user.id };
const token = { actor, actorId: id("a"), x: 100, y: 100, width: 1, height: 1 };
const wall = { door: 1, ds: 2, c: [200, 100, 200, 200], flags: { [DATA_SCOPE]: { [LOCK]: lock } },
  async update({ ds }) { this.ds = ds; return this; } };
const card = { actorIds: [token.actorId], typeId: "engineering", level: 4 };
const scene = { grid: { size: 100 }, walls: new Map([[id("w"), wall]]), tokens: new Map([[id("t"), token]]) };
const request = { id: id("r"), sent: Date.now(), action: "scan", cardId: id("c"),
  sceneId: id("s"), wallId: id("w"), tokenId: id("t") };
let savedPresets = [];

globalThis.CONST = { WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
  WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
globalThis.foundry = { utils: { randomID: () => id("p") } };
globalThis.game = { i18n: { localize: key => key }, user: gm, users: { activeGM: gm }, settings: { get(scope, name) {
  assert.equal(scope, DATA_SCOPE);
  if (name === PRESETS) return savedPresets;
  return name === TYPES ? [{ id: "engineering", name: "Engineering" }] : name === REGISTRY ? [id("c")] : [];
}, async set(scope, name, value) {
  assert.equal(scope, DATA_SCOPE);
  assert.equal(name, PRESETS);
  savedPresets = value;
} }, journal: new Map([[id("c"), { flags: { [DATA_SCOPE]: { [CARD]: card } } }]]),
  scenes: new Map([[id("s"), scene]]), actors: new Map([[token.actorId, actor]]) };

test("load runtime templates under the renamed manifest while preserving world storage keys", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));
  assert.equal(manifest.id, ID);
  assert.equal(template("credential"), "modules/holosuite-keycards/templates/credential.hbs");
  assert.equal(DATA_SCOPE, "holosuite-security-cards");
  assert.equal(lockOf(wall), lock);
});

test("authenticate requests using the User operation sender, not claimed payload identity", () => {
  const patch = { flags: { [ID]: { [REQUEST]: JSON.stringify({ ...request, userId: user.id }) } } };
  assert.equal(authenticatedRequest(user, patch, id("f")), null);
  assert.equal(authenticatedRequest(user, patch, user.id)?.wallId, id("w"));
  assert.equal(authenticatedRequest(user, patch, user.id, request.sent + 20001), null);
});

test("match assignment, credential type and inclusive clearance", () => {
  assert.equal(checkCredential(card, token.actorId, lock), "Granted");
  assert.equal(checkCredential({ ...card, level: 3 }, token.actorId, lock), "LowClearance");
  assert.equal(checkCredential({ ...card, typeId: "security", level: 10 }, token.actorId, lock), "WrongType");
  assert.equal(checkCredential(card, id("x"), lock), "Unassigned");
  assert.equal(checkCredential(undefined, token.actorId, lock), "Unassigned");
});

test("authenticate terminal scans and verify the presenting Actor's current card assignment and ownership", () => {
  const scan = { id: request.id, sent: request.sent, action: "terminal-scan",
    terminalId: "terminal-vault", actorId: token.actorId, cardId: request.cardId };
  const patch = value => ({ flags: { [ID]: { [REQUEST]: JSON.stringify(value) } } });
  assert.equal(authenticatedRequest(user, patch(scan), user.id)?.terminalId, scan.terminalId);
  assert.equal(authenticatedRequest(user, patch(scan), id("x")), null);
  assert.equal(authenticatedRequest(user, patch({ ...scan, actorId: "" }), user.id), null);
  assert.equal(checkActorKeycard(user, scan.actorId, scan.cardId, lock), "Granted");
  assert.equal(checkActorKeycard({ ...user, id: id("x") }, scan.actorId, scan.cardId, lock), "Unassigned");
  assert.equal(checkActorKeycard(user, scan.actorId, id("x"), lock), "Unassigned");
  assert.equal(checkActorKeycard(user, scan.actorId, scan.cardId, { ...lock, minimumClearance: 5 }), "LowClearance");
});

test("measure proximity against the wall segment from the token footprint", () => {
  assert.equal(withinReach(scene, token, wall), true);
  assert.equal(withinReach(scene, { ...token, x: 350 }, wall), false);
});

test("require the token and door to share the player's viewed level on v14", () => {
  const player = { ...user, viewedLevel: "lower" };
  const layeredToken = { ...token, locatedInLevel: level => level === "lower" };
  const lowerDoor = { ...wall, includedInLevel: level => level === "lower" };
  const upperDoor = { ...wall, includedInLevel: level => level === "upper" };
  assert.equal(tokenEligible(player, scene, layeredToken, lowerDoor), true);
  assert.equal(tokenEligible(player, scene, layeredToken, upperDoor), false);
  assert.equal(tokenEligible({ ...player, viewedLevel: "upper" }, scene, layeredToken, upperDoor), false);
  assert.equal(tokenEligible(user, scene, layeredToken, lowerDoor), false);
});

test("deny deleted targets, remote tokens and changed scenes without changing the wall", async () => {
  assert.equal(await authorize({ ...request, wallId: id("x") }, user), "DoorUnavailable");
  assert.equal(await authorize({ ...request, tokenId: id("x") }, user), "NoToken");
  assert.equal(await authorize(request, { ...user, viewedScene: id("x") }), "DoorUnavailable");
  assert.equal(await authorize({ ...request, cardId: id("x") }, user), "Unassigned");
  assert.equal(wall.ds, 2);
});

test("serialize concurrent scans, open once, and close directly to the locked state", async () => {
  const run = () => serializeWall(request.sceneId, request.wallId, () => authorize(request, user));
  assert.deepEqual(await Promise.all([run(), run()]), ["Granted", "DoorUnavailable"]);
  assert.equal(wall.ds, 1);
  assert.equal(await authorize({ ...request, action: "close" }, user), "Closed");
  assert.equal(wall.ds, 2);
  assert.equal(lockOf(wall), lock);
});

test("save reusable presets and apply a snapshot only to unique existing doors", async () => {
  const rules = { typeId: "engineering", minimumClearance: 4, autoRelock: false };
  const preset = await savePreset("", " Engineering 4 ", rules);
  assert.equal(preset.name, "Engineering 4");
  await assert.rejects(savePreset("", "engineering 4", rules), /InvalidPreset/);
  await assert.rejects(savePreset(preset.id, "Engineering 4", { ...rules, minimumClearance: 11 }), /InvalidDoor/);

  let updates;
  const targetScene = { walls: new Map([["door", { id: "door", door: 1 }], ["solid", { id: "solid", door: 0 }]]),
    async updateEmbeddedDocuments(type, values) {
      assert.equal(type, "Wall");
      updates = values;
      return values;
    } };
  assert.equal(await applyPreset(preset.id, targetScene, ["door", "solid", "deleted", "door"]), 1);
  assert.deepEqual(updates, [{ _id: "door", ds: 2, flags: { [DATA_SCOPE]: { [LOCK]: {
    enabled: true, acceptedTypeIds: ["engineering"], minimumClearance: 4, autoRelock: false
  } } } }]);
  await savePreset(preset.id, "Engineering 5", { ...rules, minimumClearance: 5 });
  assert.equal(presets()[0].id, preset.id);
  await deletePreset(preset.id);
  assert.equal(updates[0].flags[DATA_SCOPE][LOCK].minimumClearance, 4);
  await assert.rejects(applyPreset(preset.id, targetScene, ["door"]), /InvalidDoor/);
});

test("door scanning uses the wallet and waits for a card from the current token", async () => {
  foundry.applications = {
    api: { ApplicationV2: class {}, HandlebarsApplicationMixin: base => base },
    handlebars: { loadTemplates: async () => {} }
  };
  globalThis.window = { innerWidth: 1024, innerHeight: 768 };
  const presentingActor = { ...actor, name: "Engineer" };
  const presentingToken = { id: id("t"), name: presentingActor.name, actor: presentingActor,
    document: { ...token, actor: presentingActor } };
  const secondActorId = id("b");
  const secondActor = { ...actor, name: "Visitor" };
  const secondToken = { id: id("v"), name: secondActor.name, actor: secondActor,
    document: { ...token, actorId: secondActorId, actor: secondActor } };
  const checkpoint = { ...scene, id: id("s"), walls: new Map() };
  const target = { ...wall, id: id("w"), parent: checkpoint };
  checkpoint.walls.set(target.id, target);
  globalThis.canvas = { scene: checkpoint, tokens: { controlled: [presentingToken, secondToken] } };
  game.actors.set(secondActorId, secondActor);
  const stored = game.journal.get(id("c"));
  stored.flags[DATA_SCOPE][CARD].name = "Engineering";
  stored.testUserPermission = () => true;
  game.user = user;
  try {
    const { ScannerApp } = await import("../scripts/scanner.mjs");
    const { WalletApp } = await import("../scripts/wallet.mjs");
    const scanner = new ScannerApp(target, [presentingToken, secondToken], {});
    assert.equal(ScannerApp.PARTS, WalletApp.PARTS);
    const initial = await scanner._prepareContext();
    assert.deepEqual(initial.faces.map(face => face.name), ["Engineering"]);
    assert.equal(initial.selectedCard, undefined);
    assert.equal(initial.canUpload, undefined);
    scanner.pinnedId = id("c");
    assert.equal((await scanner._prepareContext()).selectedCard?.id, id("c"));

    scanner.tokenId = secondToken.id;
    const otherToken = await scanner._prepareContext();
    assert.equal(otherToken.token.id, secondToken.id);
    assert.deepEqual(otherToken.faces, []);
    assert.equal(scanner.pinnedId, undefined);
  } finally {
    game.user = gm;
    game.actors.delete(secondActorId);
  }
});
