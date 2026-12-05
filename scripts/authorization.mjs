import { gmAuthority, lockOf, owns, secured, validLevel } from "./constants.mjs";
import { credentialRecord, registeredHierarchy, types, walletClearances } from "./store.mjs";
import { accessClearances } from "./hierarchy.mjs";
import { actorHasCredential } from "./inventory.mjs";

export function withinReach(scene, token, wall) {
  const [ax, ay, bx, by] = wall.c;
  const grid = Number(scene.grid?.size);
  const { x, y, width, height } = token;
  if (![ax, ay, bx, by, grid, x, y, width, height].every(Number.isFinite) || grid <= 0) return false;
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const cx = x + width * grid / 2;
  const cy = y + height * grid / 2;
  const along = length ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / length)) : 0;
  const gapX = Math.max(0, Math.abs(cx - (ax + along * dx)) - width * grid / 2);
  const gapY = Math.max(0, Math.abs(cy - (ay + along * dy)) - height * grid / 2);
  return Math.hypot(gapX, gapY) <= grid;
}

function canPresentToken(user, token) {
  return !!token && (user.isGM || !token.hidden) && owns(game.actors.get(token.actorId), user) && owns(token.actor, user);
}

function tokenInReach(user, scene, token, wall) {
  // Foundry v14 can place tokens and doors on different floors at the same coordinates.
  if (typeof wall.includedInLevel === "function") {
    const level = user.viewedLevel;
    if (!level || !token.locatedInLevel(level) || !wall.includedInLevel(level)) return false;
  }
  return withinReach(scene, token, wall);
}

export function tokenEligible(user, scene, token, wall) {
  return canPresentToken(user, token) && tokenInReach(user, scene, token, wall);
}

export function checkCredential(card, actorId, lock) {
  if (!actorHasCredential(card, actorId)) return "Unassigned";
  const knownTypes = new Set(types().map(type => type.id));
  const clearances = accessClearances(card, card.id && registeredHierarchy(), id => knownTypes.has(id));
  return checkClearances(clearances, lock);
}

function checkClearances(clearances, lock) {
  let matchesType = false;
  for (const [typeId, level] of clearances) {
    if (!lock.acceptedTypeIds?.includes(typeId)) continue;
    if (validLevel(level) && validLevel(lock.minimumClearance) && level >= lock.minimumClearance) return "Granted";
    matchesType = true;
  }
  return matchesType ? "LowClearance" : "WrongType";
}

export function checkActorKeycard(user, actorId, cardId, lock) {
  if (!user?.active || !owns(game.actors.get(actorId), user)) return "Unassigned";
  if (!game.user.isGM) {
    const clearances = game.user.id === user.id && walletClearances(actorId, cardId);
    return Array.isArray(clearances) ? checkClearances(clearances.filter(Array.isArray), lock) : "Unassigned";
  }
  return checkCredential(credentialRecord(cardId), actorId, lock);
}

export async function authorize(request, user) {
  if (!game.user.isGM || gmAuthority()?.id !== game.user.id || !user?.active) return "NoGM";
  const { sceneId, wallId, tokenId, cardId, action } = request;
  const scene = game.scenes.get(sceneId);
  const wall = scene?.walls.get(wallId);
  const lock = lockOf(wall);
  if (!wall || !lock?.enabled || (!user.isGM && wall.door === CONST.WALL_DOOR_TYPES.SECRET)
    || user.viewedScene !== sceneId) return "DoorUnavailable";
  if (!user.can("WALL_DOORS") || (game.paused && !user.isGM)) return "CannotInteract";
  const token = scene.tokens.get(tokenId);
  if (!canPresentToken(user, token)) return "NoToken";
  const result = action !== "close" && secured(wall)
    ? checkCredential(credentialRecord(cardId), token.actorId, lock)
    : "DoorUnavailable";
  // Report the card mismatch even when the presenting token also fails the reach check.
  if (result === "WrongType") return result;
  if (!tokenInReach(user, scene, token, wall)) return "NoToken";
  const states = CONST.WALL_DOOR_STATES;
  if (action === "close") {
    if (wall.ds !== states.OPEN || !lock.autoRelock) return "DoorUnavailable";
    const updated = await wall.update({ ds: states.LOCKED });
    return updated?.ds === states.LOCKED ? "Closed" : "DoorUnavailable";
  }
  if (result !== "Granted") return result;
  const updated = await wall.update({ ds: states.OPEN });
  return updated?.ds === states.OPEN ? "Granted" : "DoorUnavailable";
}
