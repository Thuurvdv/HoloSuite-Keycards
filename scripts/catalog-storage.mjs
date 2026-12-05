import { CARD, DATA_SCOPE, dataFlag, REGISTRY, t } from "./constants.mjs";

const packName = "holosuite-keycards";
const packId = `world.${packName}`;
const catalogFlag = "catalog";
const ownership = { PLAYER: "NONE", TRUSTED: "NONE", ASSISTANT: "NONE", GAMEMASTER: "OWNER" };
let catalog;

function privatePack() {
  const pack = game.packs?.get(packId);
  if (pack && ["PLAYER", "TRUSTED", "ASSISTANT"].some(role => pack.ownership?.[role] !== "NONE")) {
    throw new Error(t("PrivateCatalogRequired"));
  }
  return pack;
}

function legacyDocuments() {
  return game.settings.get(DATA_SCOPE, REGISTRY).flatMap(id => {
    const doc = game.journal.get(id);
    return dataFlag(doc, CARD) ? [doc] : [];
  });
}

export function catalogRecords() {
  if (catalog) {
    if (!privatePack()) return [];
    return dataFlag(catalog, catalogFlag).records;
  }
  if (game.packs?.has(packId)) return [];
  return legacyDocuments().map(doc => ({ ...dataFlag(doc, CARD), id: doc.id }));
}

export async function writeCatalog(records) {
  if (!catalog || !privatePack()) throw new Error(t("Unavailable"));
  const updated = await catalog.update({ [`flags.${DATA_SCOPE}.${catalogFlag}.records`]: records });
  // Foundry returns no document when the update has no changes.
  if (updated) catalog = updated;
}

export async function loadCatalog({ initialize = false } = {}) {
  let pack = privatePack();
  if (!pack && initialize) {
    const Compendium = foundry.documents?.collections?.CompendiumCollection
      ?? (typeof CompendiumCollection !== "undefined" ? CompendiumCollection : null);
    pack = await Compendium.createCompendium({ name: packName, label: t("CatalogName"), type: "JournalEntry", ownership });
    await pack.configure({ ownership, locked: false });
    pack = privatePack();
  }
  if (!pack) return;
  catalog = (await pack.getDocuments()).find(doc => dataFlag(doc, catalogFlag)?.records);
  if (!initialize) return;
  const legacy = legacyDocuments();
  const migrated = legacy.map(doc => ({ ...dataFlag(doc, CARD), id: doc.id }));
  if (!catalog) {
    catalog = await CONFIG.JournalEntry.documentClass.create({ name: t("CatalogName"),
      flags: { [DATA_SCOPE]: { [catalogFlag]: { records: migrated } } } }, { pack: packId });
    if (!catalog) throw new Error(t("Unavailable"));
  } else if (migrated.length) {
    const records = catalogRecords();
    const existing = new Set(records.map(card => card.id));
    const remaining = migrated.filter(card => !existing.has(card.id));
    if (remaining.length) await writeCatalog([...records, ...remaining]);
  }
}

export async function finishLegacyMigration() {
  if (!game.settings.get(DATA_SCOPE, REGISTRY).length) return;
  const legacy = legacyDocuments();
  const copied = new Set(catalogRecords().map(card => card.id));
  if (legacy.some(doc => !copied.has(doc.id))) throw new Error(t("Unavailable"));
  const generated = [];
  for (const doc of legacy) {
    if (hasOtherJournalData(doc)) await doc.unsetFlag(DATA_SCOPE, CARD);
    else generated.push(doc.id);
  }
  if (generated.length) await CONFIG.JournalEntry.documentClass.deleteDocuments(generated);
  await game.settings.set(DATA_SCOPE, REGISTRY, []);
}

function hasOtherJournalData(doc) {
  return doc.pages?.size || Object.entries(doc.flags ?? {}).some(([scope, flags]) =>
    scope === DATA_SCOPE ? Object.keys(flags).some(key => key !== CARD) : Object.keys(flags).length);
}

export function watchCatalog(changed) {
  for (const event of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry"]) {
    Hooks.on(event, doc => {
      if (doc.pack !== packId || !dataFlag(doc, catalogFlag)) return;
      catalog = event === "deleteJournalEntry" ? undefined : doc;
      changed();
    });
  }
}
