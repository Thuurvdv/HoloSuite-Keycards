import { CARD, dataFlag, gmAuthority, lockOf, owns, secured, validLevel } from "./constants.mjs";
import { cardDocument, typeExists } from "./store.mjs";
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

export function tokenEligible(user, scene, token, wall) {
  const actor = game.actors.get(token?.actorId);
  if (!token || (!user.isGM && token.hidden) || !owns(actor, user) || !owns(token.actor, user)) return false;
  // Foundry v14 can place tokens and doors on different floors at the same coordinates.
  if (typeof wall.includedInLevel === "function") {
    const level = user.viewedLevel;
    if (!level || !token.locatedInLevel(level) || !wall.includedInLevel(level)) return false;
  }
  return withinReach(scene, token, wall);
}

export function checkCredential(card, actorId, lock) {
  if (!actorHasCredential(card, actorId)) return "Unassigned";
  if (!lock.acceptedTypeIds?.includes(card.typeId) || !typeExists(card.typeId)) return "WrongType";
  if (!validLevel(card.level) || !validLevel(lock.minimumClearance) || card.level < lock.minimumClearance) {
    return "LowClearance";
  }
  return "Granted";
}

export function checkActorKeycard(user, actorId, cardId, lock) {
  if (!user?.active || !owns(game.actors.get(actorId), user)) return "Unassigned";
  return checkCredential(dataFlag(cardDocument(cardId), CARD), actorId, lock);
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
  if (!tokenEligible(user, scene, token, wall)) return "NoToken";
  const states = CONST.WALL_DOOR_STATES;
  if (action === "close") {
    if (wall.ds !== states.OPEN || !lock.autoRelock) return "DoorUnavailable";
    const updated = await wall.update({ ds: states.LOCKED });
    return updated?.ds === states.LOCKED ? "Closed" : "DoorUnavailable";
  }
  if (!secured(wall)) return "DoorUnavailable";
  const card = dataFlag(cardDocument(cardId), CARD);
  const result = checkCredential(card, token.actorId, lock);
  if (result !== "Granted") return result;
  const updated = await wall.update({ ds: states.OPEN });
  return updated?.ds === states.OPEN ? "Granted" : "DoorUnavailable";
}
