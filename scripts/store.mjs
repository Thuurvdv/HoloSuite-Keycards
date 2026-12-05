import { CARD, currentAssetPath, DATA_SCOPE, dataFlag, ID, PATH, REGISTRY, TYPES, gmAuthority, lockOf, owns, t, validImagePath, validLevel } from "./constants.mjs";
import { classificationStyle } from "./classifications.mjs";
import { actorHasCredential, credentialActorIds, itemLink, resolveLinkedItem } from "./inventory.mjs";
import { cardDesign, layoutPreset } from "./card-design.mjs";
import { accessClearances, cardBranch, cardHierarchy, MAX_CARD_LEVELS } from "./hierarchy.mjs";
import { catalogRecords, finishLegacyMigration, loadCatalog, watchCatalog, writeCatalog } from "./catalog-storage.mjs";

// Generate seed IDs once so every client uses the same keys for the built-in types.
const defaultTypeIds = {
  security: "fUnFaPuV2gy7BX2m",
  engineering: "vqtyTenEdfrYlyJe",
  medical: "YUsZPFeTLU0Jl4Zc",
  administration: "8mjz8uVfgAyocN8G",
  general: "mh0pA3652TgjMA5C"
};
const defaultTypeKeys = new Map(Object.entries(defaultTypeIds).map(([key, id]) => [id, key]));
const walletFlag = "wallet";
const layoutsSetting = "cardLayouts";
const typeEntries = () => game.settings.get(DATA_SCOPE, TYPES).map(type => ({
  ...type,
  id: Object.hasOwn(defaultTypeIds, type.id) ? defaultTypeIds[type.id] : type.id,
  externalId: type.externalId ?? type.id.toLowerCase()
}));
export const types = () => typeEntries().map(type => {
  const key = defaultTypeKeys.get(type.id) ?? type.id;
  return { ...type, name: type.name ?? t(`Type.${key}`), ...classificationStyle(key, type) };
});
export const typeName = id => types().find(type => type.id === id)?.name ?? t("Unavailable");
export const typeExists = id => types().some(type => type.id === id);

export function registerSettings() {
  game.settings.register(DATA_SCOPE, TYPES, { scope: "world", config: false, type: Array,
    default: Object.entries(defaultTypeIds).map(([externalId, id]) => ({ id, externalId })), onChange: changed });
  game.settings.register(DATA_SCOPE, REGISTRY, { scope: "world", config: false, type: Array,
    default: [], onChange: changed });
  game.settings.register(DATA_SCOPE, layoutsSetting, { scope: "world", config: false, type: Array, default: [] });
}

function changed() {
  Hooks.callAll(`${ID}.changed`);
}

export function credentialRecord(id) {
  return catalogRecords().find(card => card.id === id);
}

export function registeredHierarchy() {
  return cardHierarchy(catalogRecords());
}

function walletRecords(actorId) {
  const actors = actorId ? [game.actors.get(actorId)] : [...game.actors.values()];
  const records = new Map();
  for (const actor of actors) {
    if (!owns(actor, game.user)) continue;
    const wallet = dataFlag(actor, walletFlag);
    if (!Array.isArray(wallet)) continue;
    for (const card of wallet) {
      if (typeof card?.name !== "string" || typeof card.id !== "string" || typeof card.image !== "string") continue;
      const previous = records.get(card.id);
      if (previous) previous.actorIds.push(actor.id);
      else records.set(card.id, { ...card, actorIds: [actor.id] });
    }
  }
  // Keep the wallet usable while the first GM migrates the old records.
  for (const id of game.settings.get(DATA_SCOPE, REGISTRY)) {
    if (records.has(id)) continue;
    const doc = game.journal.get(id);
    const card = dataFlag(doc, CARD);
    if (!card || !doc.testUserPermission(game.user, "OBSERVER")) continue;
    const actorIds = actors.filter(actor => owns(actor, game.user) && actorHasCredential(card, actor.id)).map(actor => actor.id);
    if (actorIds.length) records.set(id, { ...card, id, actorIds, clearances: [[card.typeId, card.level]] });
  }
  return [...records.values()];
}

export function walletClearances(actorId, cardId) {
  return walletRecords(actorId).find(card => card.id === cardId)?.clearances;
}

export function cards(actorId) {
  const access = new Map(types().map(type => [type.id, type]));
  const records = game.user.isGM ? catalogRecords() : walletRecords(actorId);
  return records.flatMap(card => {
    if (game.user.isGM && actorId && !actorHasCredential(card, actorId)) return [];
    const type = access.get(card.typeId);
    const imagePath = currentAssetPath(card.image || "");
    return [{ ...card, actorIds: actorId && card.itemLink ? [actorId] : credentialActorIds(card),
      type: type?.name ?? t("Unavailable"), ...classificationStyle(card.typeId, type),
      imagePath, image: imagePath || `${PATH}/assets/reader.svg` }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function requireGM() {
  if (!game.user.isGM) throw new Error(t("GMOnly"));
  if (gmAuthority()?.id !== game.user.id) throw new Error(t("ActiveGMOnly"));
}

// Serialize catalog mutations and wallet synchronization on the active GM client.
let edits = Promise.resolve();
let catalogReady = false;
function edit(operation) {
  requireGM();
  const result = edits.then(async () => {
    requireGM();
    if (!catalogReady) {
      await loadCatalog({ initialize: true });
      requireGM();
      if (game.settings.get(DATA_SCOPE, REGISTRY).length) {
        await syncWallets();
        await finishLegacyMigration();
      }
      catalogReady = true;
    }
    requireGM();
    return operation();
  });
  edits = result.catch(() => {});
  return result;
}

async function syncWallets() {
  const records = catalogRecords();
  const hierarchy = cardHierarchy(records);
  const knownTypes = new Set(types().map(type => type.id));
  const wallets = new Map();
  for (const card of records) {
    const { id, name, description = "", image = "", level, typeId, design } = card;
    const projection = { id, name, description, image, level, typeId, ...(design ? { design } : {}),
      clearances: [...accessClearances(card, hierarchy, type => knownTypes.has(type))] };
    for (const actorId of credentialActorIds(card)) {
      const wallet = wallets.get(actorId) ?? [];
      wallet.push(projection);
      wallets.set(actorId, wallet);
    }
  }
  const updates = [];
  for (const actor of game.actors.values()) {
    const current = dataFlag(actor, walletFlag) ?? [];
    const next = wallets.get(actor.id) ?? [];
    if (JSON.stringify(current) !== JSON.stringify(next)) {
      updates.push({ _id: actor.id, [`flags.${DATA_SCOPE}.${walletFlag}`]: next });
    }
  }
  if (updates.length) await CONFIG.Actor.documentClass.updateDocuments(updates);
}

async function saveRecords(records) {
  await writeCatalog(records);
  await syncWallets().catch(error => console.error(ID, error));
}

function replaceCard(card) {
  return saveRecords(catalogRecords().map(current => current.id === card.id ? card : current));
}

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
    const current = id ? credentialRecord(id) : null;
    if (id && !current) throw new Error(t("Unavailable"));
    const uuid = values.itemUuid;
    const linked = uuid && uuid !== current?.itemLink?.uuid
      ? itemLink(await resolveLinkedItem(uuid))
      : uuid === "" ? null : current?.itemLink ?? null;
    const card = { ...current, id: id || foundry.utils.randomID(), name, description: String(values.description ?? "").trim().slice(0, 1000),
      image: image ?? current?.image ?? "", typeId: values.typeId, level, actorIds: current?.actorIds ?? [], itemLink: linked };
    const design = current?.design ?? values.design;
    if (design) card.design = cardDesign(design, { stored: true });
    if (current) await replaceCard(card);
    else await saveRecords([...catalogRecords(), card]);
    return card.id;
  });
}

export function saveCardDesign(id, artwork, design) {
  return edit(async () => {
    const card = credentialRecord(id);
    if (!card) throw new Error(t("Unavailable"));
    const image = String(artwork ?? "").trim().slice(0, 1024);
    if (!validImagePath(image)) throw new Error(t("InvalidImage"));
    await replaceCard({ ...card, image, design: cardDesign(design) });
  });
}

export const cardLayouts = () => game.settings.get(DATA_SCOPE, layoutsSetting);

export function saveCardLayout(name, design) {
  return edit(async () => {
    const label = name.trim().slice(0, 60);
    if (!label) throw new Error(t("LayoutNameRequired"));
    const layouts = cardLayouts();
    const current = layouts.find(layout => layout.name.toLowerCase() === label.toLowerCase());
    const entry = { id: current?.id ?? foundry.utils.randomID(), name: label, design: layoutPreset(design) };
    await game.settings.set(DATA_SCOPE, layoutsSetting, current
      ? layouts.map(layout => layout.id === entry.id ? entry : layout) : [...layouts, entry]);
    return entry.id;
  });
}

export function deleteCardLayout(id) {
  return edit(async () => {
    await game.settings.set(DATA_SCOPE, layoutsSetting, cardLayouts().filter(layout => layout.id !== id));
  });
}

export function deleteCard(id) {
  return edit(async () => {
    await saveRecords(catalogRecords().filter(card => card.id !== id));
  });
}

export function setCardParent(id, parentId) {
  return edit(async () => {
    const hierarchy = registeredHierarchy();
    const card = hierarchy.byId.get(id);
    if (!card || (parentId !== null && !hierarchy.byId.has(parentId))) throw new Error(t("Unavailable"));
    if (card.parentId === parentId) return;

    const ancestors = new Set([id]);
    let parent = hierarchy.byId.get(parentId);
    while (parent) {
      if (ancestors.has(parent.id)) throw new Error(t("CardHierarchyCycle"));
      ancestors.add(parent.id);
      parent = hierarchy.byId.get(parent.parentId);
    }
    for (const { level } of cardBranch(hierarchy, card)) {
      if (level + ancestors.size - 1 > MAX_CARD_LEVELS) {
        throw new Error(t("CardHierarchyLimit", { levels: MAX_CARD_LEVELS }));
      }
    }
    await replaceCard({ ...card, parentId });
  });
}

export function assignCard(id, actorId, assigned) {
  return edit(async () => {
    const card = credentialRecord(id);
    if (!card || (assigned && !game.actors.has(actorId))) throw new Error(t("Unavailable"));
    if (card.itemLink) throw new Error(t("InventoryManaged"));
    const actorIds = new Set(card.actorIds);
    if (assigned) actorIds.add(actorId);
    else actorIds.delete(actorId);
    await replaceCard({ ...card, actorIds: [...actorIds] });
  });
}

export function reconcileOwnership() {
  return edit(async () => {
    const records = catalogRecords();
    const reconciled = records.map(card => {
      const actorIds = card.actorIds.filter(id => game.actors.has(id));
      return actorIds.length === card.actorIds.length ? card : { ...card, actorIds };
    });
    if (reconciled.some((card, index) => card !== records[index])) await writeCatalog(reconciled);
    await syncWallets();
  });
}

export async function refreshCatalog() {
  if (!game.user.isGM) return;
  if (gmAuthority()?.id === game.user.id) return reconcileOwnership();
  catalogReady = false;
  await loadCatalog();
  changed();
}

export function saveType(id, value) {
  return edit(async () => {
    const values = typeof value === "string" ? { name: value } : value;
    const name = String(values.name ?? "").trim().slice(0, 60);
    const entries = typeEntries();
    const current = entries.find(type => type.id === id);
    if (id && !current) throw new Error(t("Unavailable"));
    if (!name || types().some(type => type.id !== id && type.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(t("InvalidType"));
    }
    const input = values.externalId == null ? undefined : String(values.externalId).trim().toLowerCase();
    const fromName = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-|-$/g, "");
    const externalId = current ? input ?? current.externalId : input || fromName || "type";
    if (!/^[a-z0-9_-]{1,60}$/.test(externalId)) throw new Error(t("InvalidExternalID"));
    if (entries.some(type => type.id !== id && type.externalId.toLowerCase() === externalId)) {
      throw new Error(t("DuplicateExternalID"));
    }
    const typeId = id || foundry.utils.randomID();
    const style = classificationStyle(defaultTypeKeys.get(typeId) ?? typeId, { ...current, ...values });
    const entry = { ...current, id: typeId, externalId, name, ...style };
    await game.settings.set(DATA_SCOPE, TYPES, id ? entries.map(type => type.id === id ? entry : type)
      : [...entries, entry]);
    return typeId;
  });
}

export function typeDependencies(id) {
  const terminal = game.modules?.get("holosuite-terminal");
  const vending = game.modules?.get("holosuite-vending-machines");
  let doors = 0;
  for (const scene of game.scenes.contents) {
    doors += scene.walls.contents.filter(wall => lockOf(wall)?.acceptedTypeIds?.includes(id)).length;
  }
  return { cards: cards().filter(card => card.typeId === id).length, doors,
    terminal: Boolean(terminal?.active && terminal.api?.usesKeycardType?.(id)),
    vending: Boolean(vending?.active && vending.api?.usesKeycardType?.(id)),
    lastType: types().length <= 1 };
}

export function deleteType(id) {
  return edit(async () => {
    if (Object.values(typeDependencies(id)).some(Boolean)) {
      throw new Error(t("TypeInUse"));
    }
    await game.settings.set(DATA_SCOPE, TYPES, typeEntries().filter(type => type.id !== id));
  });
}

export function watchCards() {
  watchCatalog(changed);
  for (const event of ["createActor", "updateActor", "deleteActor", "createUser", "updateUser", "deleteUser"]) {
    Hooks.on(event, (_doc, changes) => {
      if (event === "updateActor" && (dataFlag(changes, walletFlag) !== undefined
        || changes?.[`flags.${DATA_SCOPE}.${walletFlag}`] !== undefined)) changed();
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
      if (gmAuthority()?.id === game.user.id) void reconcileOwnership().catch(console.error);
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
