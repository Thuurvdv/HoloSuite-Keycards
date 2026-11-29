import { t } from "./constants.mjs";

function sourceUuid(item) {
  return item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
}

export async function resolveLinkedItem(uuid) {
  if (typeof uuid !== "string" || !uuid || uuid.length > 512) throw new Error(t("InvalidLinkedItem"));
  const item = await (foundry.utils.fromUuid ?? globalThis.fromUuid)(uuid).catch(() => null);
  if (item?.documentName !== "Item" || item.uuid !== uuid || item.parent?.isToken) {
    throw new Error(t("InvalidLinkedItem"));
  }
  return item;
}

export function itemLink(item) {
  return { uuid: item.uuid, source: sourceUuid(item) || null, name: item.name };
}

function hasLinkedItem(actor, link) {
  for (const item of actor?.items?.values() ?? []) {
    const sources = [item.uuid, sourceUuid(item), item._stats?.duplicateSource];
    if (sources.includes(link.uuid) || (link.source && sources.includes(link.source))) return true;
  }
  return false;
}

export function actorHasCredential(card, actorId) {
  if (!card) return false;
  return card.itemLink ? hasLinkedItem(game.actors.get(actorId), card.itemLink) : card.actorIds.includes(actorId);
}

export function credentialActorIds(card) {
  if (!card.itemLink) return card.actorIds;
  return [...game.actors.values()].filter(actor => hasLinkedItem(actor, card.itemLink)).map(actor => actor.id);
}
