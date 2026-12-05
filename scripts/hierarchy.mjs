import { validLevel } from "./constants.mjs";

export const MAX_CARD_LEVELS = 5;

export function cardHierarchy(cards) {
  const byId = new Map(cards.map(card => [card.id, card]));
  const children = new Map();
  for (const card of cards) {
    const parentId = byId.has(card.parentId) ? card.parentId : null;
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(card);
  }
  return { byId, children };
}

export function* cardBranch(hierarchy, card, level = 1, seen = new Set()) {
  if (level > MAX_CARD_LEVELS || seen.has(card.id)) return;
  seen.add(card.id);
  yield { card, level };
  for (const child of hierarchy.children.get(card.id) ?? []) {
    yield* cardBranch(hierarchy, child, level + 1, seen);
  }
}

export function accessClearances(card, hierarchy, accessTypeExists) {
  const clearances = new Map();
  const branch = hierarchy ? cardBranch(hierarchy, card) : [{ card }];
  for (const { card: entry } of branch) {
    if (!accessTypeExists(entry.typeId)) continue;
    const current = clearances.get(entry.typeId) ?? null;
    clearances.set(entry.typeId, validLevel(entry.level) ? Math.max(current ?? 0, entry.level) : current);
  }
  return clearances;
}
