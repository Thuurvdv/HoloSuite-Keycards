import { CARD, currentAssetPath, DATA_SCOPE, dataFlag, ID, LOCK, PATH, PRESETS, REGISTRY, TYPES, gmAuthority, isDoor, lockOf, owns, t, validLevel } from "./constants.mjs";
import { classificationStyle } from "./classifications.mjs";
import { actorHasCredential, credentialActorIds, itemLink, resolveLinkedItem } from "./inventory.mjs";
import { cardDesign } from "./card-design.mjs";

const defaults = ["security", "engineering", "medical", "administration", "general"];
const cardClass = () => CONFIG.JournalEntry.documentClass;
const registry = () => game.settings.get(DATA_SCOPE, REGISTRY);
export const types = () => game.settings.get(DATA_SCOPE, TYPES).map(type => ({
  ...type, name: type.name ?? t(`Type.${type.id}`), ...classificationStyle(type.id, type)
}));
export const typeName = id => types().find(type => type.id === id)?.name ?? t("Unavailable");
export const typeExists = id => types().some(type => type.id === id);
export const presets = () => game.settings.get(DATA_SCOPE, PRESETS).slice().sort((a, b) => a.name.localeCompare(b.name));

export function registerSettings() {
  game.settings.register(DATA_SCOPE, TYPES, { scope: "world", config: false, type: Array,
    default: defaults.map(id => ({ id })), onChange: changed });
  game.settings.register(DATA_SCOPE, REGISTRY, { scope: "world", config: false, type: Array,
    default: [], onChange: changed });
  game.settings.register(DATA_SCOPE, PRESETS, { scope: "world", config: false, type: Array, default: [] });
}

function changed() {
  Hooks.callAll(`${ID}.changed`);
}

export function cardDocument(id) {
  if (!registry().includes(id)) return undefined;
  return game.journal.get(id);
}

export function cards(actorId) {
  const access = new Map(types().map(type => [type.id, type]));
  return registry().flatMap(id => {
    const doc = game.journal.get(id);
    const card = dataFlag(doc, CARD);
    if (!card || !doc.testUserPermission(game.user, "OBSERVER")) return [];
    if (actorId && !actorHasCredential(card, actorId)) return [];
    const type = access.get(card.typeId);
    const imagePath = currentAssetPath(card.image || "");
    return [{ ...card, id, actorIds: actorId && card.itemLink ? [actorId] : credentialActorIds(card),
      type: type?.name ?? t("Unavailable"), ...classificationStyle(card.typeId, type),
      imagePath, image: imagePath || `${PATH}/assets/reader.svg` }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function requireGM() {
  if (!game.user.isGM) throw new Error(t("GMOnly"));
  if (gmAuthority()?.id !== game.user.id) throw new Error(t("ActiveGMOnly"));
}

function ownership(actorIds) {
  const actors = actorIds.map(id => game.actors.get(id)).filter(Boolean);
  return Object.fromEntries([["default", CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE],
    ...game.users.filter(user => !user.isGM && actors.some(actor => owns(actor, user)))
      .map(user => [user.id, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER])]);
}

function updateCard(doc, changes, next) {
  const replacement = foundry.data?.operators?.ForcedReplacement;
  const permissions = replacement ? replacement.create(next) : {
    ...Object.fromEntries(Object.keys(doc.ownership).filter(id => !(id in next)).map(id => [`-=${id}`, null])),
    ...next
  };
  return doc.update({ flags: { [DATA_SCOPE]: { [CARD]: changes } }, ownership: permissions });
}

// Serialize catalog mutations on the GM client. All authority comes from registered Journal documents.
let edits = Promise.resolve();
function edit(operation) {
  requireGM();
  const result = edits.then(() => {
    requireGM();
    return operation();
  });
  edits = result.catch(() => {});
  return result;
}

export const validImagePath = image => !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(image) || /^https?:\/\//i.test(image);

export function saveCard(id, values) {
  return edit(async () => {
    const name = String(values.name ?? "").trim().slice(0, 100);
    const level = Number(values.level);
    if (!name || values.level === "" || !validLevel(level) || !typeExists(values.typeId)) {
      throw new Error(t("InvalidCard"));
    }
    const image = values.image == null ? undefined : String(values.image).trim().slice(0, 1024);
    if (image !== undefined && !validImagePath(image)) {
      throw new Error(t("InvalidImage"));
    }
    const doc = id ? cardDocument(id) : null;
    if (id && !doc) throw new Error(t("Unavailable"));
    const current = dataFlag(doc, CARD);
    const uuid = values.itemUuid;
    const linked = uuid && uuid !== current?.itemLink?.uuid
      ? itemLink(await resolveLinkedItem(uuid))
      : uuid === "" ? null : current?.itemLink ?? null;
    const card = { name, description: String(values.description ?? "").trim().slice(0, 1000),
      image: image ?? current?.image ?? "", typeId: values.typeId, level, actorIds: current?.actorIds ?? [], itemLink: linked };
    const design = current?.design ?? values.design;
    if (design) card.design = cardDesign(design);
    const next = ownership(credentialActorIds(card));
    if (doc) {
      await updateCard(doc, card, next);
      return id;
    }
    const entry = await cardClass().create({
      name: t("JournalName"), ownership: next, flags: { [DATA_SCOPE]: { [CARD]: card } }
    });
    if (!entry) throw new Error(t("Unavailable"));
    try {
      await game.settings.set(DATA_SCOPE, REGISTRY, [...registry(), entry.id]);
    } catch (error) {
      await entry.delete();
      throw error;
    }
    return entry.id;
  });
}

export function saveCardDesign(id, artwork, design) {
  return edit(async () => {
    const doc = cardDocument(id);
    if (!dataFlag(doc, CARD)) throw new Error(t("Unavailable"));
    const image = String(artwork ?? "").trim().slice(0, 1024);
    if (!validImagePath(image)) throw new Error(t("InvalidImage"));
    await doc.update({ flags: { [DATA_SCOPE]: { [CARD]: { image, design: cardDesign(design) } } } });
  });
}

export function deleteCard(id) {
  return edit(async () => {
    await cardDocument(id)?.delete();
    await game.settings.set(DATA_SCOPE, REGISTRY, registry().filter(value => value !== id));
  });
}

export function assignCard(id, actorId, assigned) {
  return edit(async () => {
    const doc = cardDocument(id);
    const card = dataFlag(doc, CARD);
    if (!card || (assigned && !game.actors.has(actorId))) throw new Error(t("Unavailable"));
    if (card.itemLink) throw new Error(t("InventoryManaged"));
    const actorIds = new Set(card.actorIds);
    if (assigned) actorIds.add(actorId);
    else actorIds.delete(actorId);
    const ids = [...actorIds];
    await updateCard(doc, { actorIds: ids }, ownership(ids));
  });
}

export function reconcileOwnership({ inventoryOnly = false } = {}) {
  return edit(async () => {
    for (const id of registry()) {
      const doc = cardDocument(id);
      const card = dataFlag(doc, CARD);
      if (!card || (inventoryOnly && !card.itemLink)) continue;
      const actorIds = card.actorIds.filter(id => game.actors.has(id));
      const next = ownership(credentialActorIds({ ...card, actorIds }));
      if (actorIds.length !== card.actorIds.length || Object.keys(doc.ownership).some(id => !(id in next))
        || Object.entries(next).some(([id, level]) => doc.ownership[id] !== level)) {
        await updateCard(doc, { actorIds }, next);
      }
    }
  });
}

export function saveType(id, value) {
  return edit(async () => {
    const values = typeof value === "string" ? { name: value } : value;
    const name = String(values.name ?? "").trim().slice(0, 60);
    const entries = game.settings.get(DATA_SCOPE, TYPES);
    if (!name || types().some(type => type.id !== id && type.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(t("InvalidType"));
    }
    if (id && !typeExists(id)) throw new Error(t("Unavailable"));
    const typeId = id || foundry.utils.randomID();
    const current = entries.find(type => type.id === id);
    const entry = { ...current, id: typeId, name, ...classificationStyle(typeId, { ...current, ...values }) };
    await game.settings.set(DATA_SCOPE, TYPES, id ? entries.map(type => type.id === id ? entry : type)
      : [...entries, entry]);
    return typeId;
  });
}

export function typeDependencies(id) {
  const terminal = game.modules?.get("holosuite-terminal");
  let doors = 0;
  for (const scene of game.scenes.contents) {
    doors += scene.walls.contents.filter(wall => lockOf(wall)?.acceptedTypeIds?.includes(id)).length;
  }
  return { cards: cards().filter(card => card.typeId === id).length, doors,
    presets: presets().filter(preset => preset.typeId === id).length,
    terminal: Boolean(terminal?.active && terminal.api?.usesKeycardType?.(id)),
    lastType: types().length <= 1 };
}

export function deleteType(id) {
  return edit(async () => {
    if (Object.values(typeDependencies(id)).some(Boolean)) {
      throw new Error(t("TypeInUse"));
    }
    await game.settings.set(DATA_SCOPE, TYPES, game.settings.get(DATA_SCOPE, TYPES).filter(type => type.id !== id));
  });
}

export function savePreset(id, name, { typeId, minimumClearance, autoRelock }) {
  return edit(async () => {
    name = name.trim().slice(0, 60);
    const entries = presets();
    if (!name || entries.some(preset => preset.id !== id && preset.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(t("InvalidPreset"));
    }
    if (!typeExists(typeId) || !validLevel(minimumClearance)) throw new Error(t("InvalidDoor"));
    if (id && !entries.some(preset => preset.id === id)) throw new Error(t("Unavailable"));
    const preset = { id: id || foundry.utils.randomID(), name, typeId, minimumClearance, autoRelock: !!autoRelock };
    await game.settings.set(DATA_SCOPE, PRESETS, [...entries.filter(entry => entry.id !== preset.id), preset]);
    return preset;
  });
}

export function deletePreset(id) {
  return edit(() => game.settings.set(DATA_SCOPE, PRESETS, presets().filter(preset => preset.id !== id)));
}

export function applyPreset(id, scene, ids) {
  return edit(async () => {
    const preset = presets().find(entry => entry.id === id);
    if (!preset || !typeExists(preset.typeId) || !validLevel(preset.minimumClearance)) {
      throw new Error(t("InvalidDoor"));
    }
    const updates = [...new Set(ids)].map(id => scene.walls.get(id)).filter(isDoor).map(wall => ({
      _id: wall.id,
      ds: CONST.WALL_DOOR_STATES.LOCKED,
      flags: { [DATA_SCOPE]: { [LOCK]: {
        enabled: true, acceptedTypeIds: [preset.typeId], minimumClearance: preset.minimumClearance,
        autoRelock: preset.autoRelock
      } } }
    }));
    if (!updates.length) throw new Error(t("Unavailable"));
    const updated = await scene.updateEmbeddedDocuments("Wall", updates);
    return updated.length;
  });
}

export function watchCards() {
  for (const event of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry"]) {
    Hooks.on(event, doc => { if (dataFlag(doc, CARD) || registry().includes(doc.id)) changed(); });
  }
  for (const event of ["createActor", "updateActor", "deleteActor", "createUser", "updateUser", "deleteUser"]) {
    Hooks.on(event, (_doc, changes) => {
      if (["updateActor", "updateUser"].includes(event)
        && !Object.keys(changes ?? {}).some(key => /^(ownership|role|name|img)(\.|$)/.test(key))) return;
      changed();
      if (gmAuthority()?.id === game.user.id) void reconcileOwnership().catch(console.error);
    });
  }
  let inventoryPending = false;
  const inventoryChanged = item => {
    if (item.parent?.documentName !== "Actor" || item.parent.isToken || inventoryPending) return;
    inventoryPending = true;
    queueMicrotask(() => {
      inventoryPending = false;
      changed();
      if (gmAuthority()?.id === game.user.id) void reconcileOwnership({ inventoryOnly: true }).catch(console.error);
    });
  };
  Hooks.on("createItem", inventoryChanged);
  Hooks.on("deleteItem", inventoryChanged);
  Hooks.on("updateItem", (item, changes) => {
    if (foundry.utils.hasProperty(changes, "_stats.compendiumSource")
      || foundry.utils.hasProperty(changes, "_stats.duplicateSource")
      || foundry.utils.hasProperty(changes, "flags.core.sourceId")
      || foundry.utils.hasProperty(changes, "flags.core.-=sourceId")) inventoryChanged(item);
  });
}
