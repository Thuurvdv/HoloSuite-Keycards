import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CARD, DATA_SCOPE, ID, LOCK, lockOf, REQUEST, REGISTRY, RESPONSE, template, TYPES } from "../scripts/constants.mjs";
import { authorize, checkActorKeycard, checkCredential, tokenEligible, withinReach } from "../scripts/authorization.mjs";
import { authenticatedRequest, serializeWall, startTransport } from "../scripts/transport.mjs";

const id = char => char.repeat(16);
const gm = { id: id("g"), active: true, isGM: true };
const user = { id: id("u"), active: true, viewedScene: id("s"), can: () => true };
const engineeringId = id("e");
const securityId = id("b");
const lock = { enabled: true, autoRelock: true, acceptedTypeIds: [engineeringId], minimumClearance: 4 };
const actor = { id: id("a"), testUserPermission: requester => requester.id === user.id };
const token = { actor, actorId: id("a"), x: 100, y: 100, width: 1, height: 1 };
const wall = { door: 1, ds: 2, c: [200, 100, 200, 200], flags: { [DATA_SCOPE]: { [LOCK]: lock } },
  async update({ ds }) { this.ds = ds; return this; } };
const card = { actorIds: [token.actorId], typeId: engineeringId, level: 4 };
const scene = { grid: { size: 100 }, walls: new Map([[id("w"), wall]]), tokens: new Map([[id("t"), token]]) };
const request = { id: id("r"), sent: Date.now(), action: "scan", cardId: id("c"),
  sceneId: id("s"), wallId: id("w"), tokenId: id("t") };
let registered = [id("c")];
let renderedWallet;

globalThis.CONST = { WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
  WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
globalThis.foundry = { applications: {
  api: {
    ApplicationV2: class {
      async render() { renderedWallet = this; }
      async close() {}
    },
    HandlebarsApplicationMixin: base => base
  },
  handlebars: { loadTemplates: async () => {} }
} };
globalThis.game = { i18n: { localize: key => key }, user: gm, users: { activeGM: gm }, settings: { get(scope, name) {
  assert.equal(scope, DATA_SCOPE);
  return name === TYPES ? [{ id: engineeringId, externalId: "engineering", name: "Engineering" }, { id: securityId, externalId: "security", name: "Security" }]
    : name === REGISTRY ? registered : [];
} }, journal: new Map([[id("c"), { id: id("c"), flags: { [DATA_SCOPE]: { [CARD]: card } } }]]),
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
  assert.equal(checkCredential({ ...card, typeId: securityId, level: 10 }, token.actorId, lock), "WrongType");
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

test("verify standalone scans on the active GM without changing the target wall", async () => {
  let updateUser;
  const previousHooks = globalThis.Hooks;
  globalThis.Hooks = { on: (_name, listener) => { updateUser = listener; } };
  try { startTransport(); }
  finally { globalThis.Hooks = previousHooks; }
  const responses = [];
  const player = { ...user, async setFlag(scope, flag, value) {
    assert.equal(scope, ID);
    assert.equal(flag, RESPONSE);
    responses.push(JSON.parse(value));
  } };
  const scan = {
    ...request, id: id("k"), sent: Date.now(), action: "credential-scan", actorId: token.actorId,
    requirements: { acceptedTypeIds: [engineeringId, securityId], minimumClearance: 4 }
  };
  const patch = value => ({ flags: { [ID]: { [REQUEST]: JSON.stringify(value) } } });

  updateUser(player, patch(scan), {}, id("x"));
  updateUser(player, patch({ ...scan, requirements: { ...scan.requirements, minimumClearance: -1 } }), {}, player.id);
  updateUser(player, patch(scan), {}, player.id);
  updateUser(player, patch(scan), {}, player.id);
  updateUser(player, patch({ ...scan, id: id("l"), actorId: id("x") }), {}, player.id);
  updateUser(player, patch({ ...scan, id: id("m"), requirements: { ...scan.requirements, minimumClearance: 5 } }), {}, player.id);
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(responses, [
    { id: id("k"), code: "Granted" }, { id: id("l"), code: "Unassigned" }, { id: id("m"), code: "LowClearance" }
  ]);
  assert.equal(wall.ds, CONST.WALL_DOOR_STATES.LOCKED);
});

test("measure proximity against the wall segment from the token footprint", () => {
  assert.equal(withinReach(scene, token, wall), true);
  assert.equal(withinReach(scene, { ...token, x: 350 }, wall), false);
});

test("open a secured door when a presented card inherits sufficient clearance", async () => {
  const parentId = id("p");
  const childId = id("d");
  const record = (id, value) => ({ id, flags: { [DATA_SCOPE]: { [CARD]: value } } });
  game.journal.set(parentId, record(parentId, { ...card, level: 1 }));
  game.journal.set(childId, record(childId, { ...card, actorIds: [], parentId }));
  registered = [...registered, parentId, childId];
  try {
    assert.equal(await authorize({ ...request, cardId: childId }, user), "Unassigned");
    assert.equal(await authorize({ ...request, cardId: parentId }, user), "Granted");
    assert.equal(wall.ds, CONST.WALL_DOOR_STATES.OPEN);
  } finally {
    wall.ds = CONST.WALL_DOOR_STATES.LOCKED;
    registered = [id("c")];
    game.journal.delete(parentId);
    game.journal.delete(childId);
  }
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

test("report a wrong card type for an owned token before a reach or floor error", async () => {
  const wrongCardId = id("d");
  const layeredToken = { ...token, locatedInLevel: level => level === "lower" };
  const layeredWall = { ...wall, includedInLevel: level => level === "lower" };
  game.journal.set(wrongCardId, { id: wrongCardId, flags: { [DATA_SCOPE]: { [CARD]: { ...card, typeId: securityId } } } });
  registered.push(wrongCardId);
  scene.tokens.set(request.tokenId, layeredToken);
  scene.walls.set(request.wallId, layeredWall);
  try {
    const scan = { ...request, cardId: wrongCardId };
    assert.equal(await authorize(scan, { ...user, viewedLevel: "lower" }), "WrongType");
    assert.equal(await authorize(scan, user), "WrongType");
    assert.equal(await authorize(request, user), "NoToken");
    assert.equal(await authorize(scan, { ...user, id: id("x") }), "NoToken");
    assert.equal(layeredWall.ds, CONST.WALL_DOOR_STATES.LOCKED);
  } finally {
    scene.tokens.set(request.tokenId, token);
    scene.walls.set(request.wallId, wall);
    registered.pop();
    game.journal.delete(wrongCardId);
  }
});

test("serialize concurrent scans, open once, and close directly to the locked state", async () => {
  const run = () => serializeWall(request.sceneId, request.wallId, () => authorize(request, user));
  assert.deepEqual(await Promise.all([run(), run()]), ["Granted", "DoorUnavailable"]);
  assert.equal(wall.ds, 1);
  assert.equal(await authorize({ ...request, action: "close" }, user), "Closed");
  assert.equal(wall.ds, 2);
  assert.equal(lockOf(wall), lock);
});

test("door scanning uses the wallet and waits for a card from the current token", async () => {
  globalThis.window = { innerWidth: 1024, innerHeight: 768 };
  const presentingActor = { ...actor, name: "Engineer" };
  const presentingToken = { id: id("t"), name: presentingActor.name, actor: presentingActor,
    document: { ...token, actor: presentingActor } };
  const secondActorId = id("b");
  const secondActor = { ...actor, id: secondActorId, name: "Visitor" };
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
    assert.equal(initial.presenterLabel, "HOLOSECURITY.PresentedBy");
    assert.equal(initial.selectedCard, undefined);
    assert.equal(initial.canUpload, undefined);
    scanner.pinnedId = id("c");
    assert.equal((await scanner._prepareContext()).selectedCard?.id, id("c"));

    scanner.pinnedId = undefined;
    scanner.result = "WrongType";
    assert.equal((await scanner._prepareContext()).reason, "HOLOSECURITY.WrongType");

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

test("the shared scan wallet switches owned actors and presents the selected card without an extra actor line", async () => {
  const { openCredentialPicker, openScanWallet } = await import("../scripts/credential-picker.mjs");
  const { WalletApp } = await import("../scripts/wallet.mjs");
  const makeActor = (char, name, owned = true) => ({
    id: id(char), name, testUserPermission: () => owned,
    flags: { [DATA_SCOPE]: { wallet: [{ id: id(name[0]), name, image: "", typeId: engineeringId, level: 4 }] } }
  });
  const first = makeActor("1", "Engineer");
  const second = makeActor("2", "Visitor");
  const unowned = makeActor("3", "Other", false);
  for (const actor of [first, second, unowned]) game.actors.set(actor.id, actor);
  const requirements = { acceptedTypeIds: [engineeringId], minimumClearance: 4 };
  const scanned = [];
  game.user = user;
  try {
    const outcome = openScanWallet([first.id, second.id, unowned.id], requirements, {
      label: "Control Room", async scan(...args) { scanned.push(args); return "Granted"; }
    });
    const wallet = renderedWallet;
    assert.equal(wallet.constructor.PARTS, WalletApp.PARTS);
    const initial = await wallet._prepareContext();
    assert.equal(initial.checkpointName, "Control Room");
    assert.equal(initial.presentingActorName, undefined);
    assert.equal(initial.presenterLabel, "HOLOSECURITY.PresentingActor");
    assert.deepEqual(initial.presenters.map(({ id }) => id), [first.id, second.id]);
    assert.deepEqual(initial.faces.map(face => face.name), ["Engineer"]);
    wallet.actorId = second.id;
    const context = await wallet._prepareContext();
    assert.deepEqual(context.faces.map(face => face.name), ["Visitor"]);
    const fields = {};
    const status = { classList: { add() {} } };
    wallet.element = { querySelector: () => ({ querySelector: selector => selector === "[role=status]" ? status : fields }) };
    await wallet.scan(context.faces[0].id);
    await wallet.close();
    assert.deepEqual(await outcome, { code: "Granted", actorId: second.id, cardId: context.faces[0].id });
    assert.deepEqual(scanned, [[second.id, context.faces[0].id]]);

    const legacy = openCredentialPicker(first.id, requirements);
    assert.equal((await renderedWallet._prepareContext()).presentingActorName, "Engineer");
    await renderedWallet.close();
    assert.equal((await legacy).code, "Cancelled");
  } finally {
    game.user = gm;
    for (const actor of [first, second, unowned]) game.actors.delete(actor.id);
  }
});
