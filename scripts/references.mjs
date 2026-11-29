import { DATA_SCOPE, lockOf, t, validLevel } from "./constants.mjs";

let byType;

function indexDoors() {
  const index = new Map();
  const scenes = [...game.scenes.contents].sort((a, b) => a.name.localeCompare(b.name));
  for (const scene of scenes) {
    const doors = [];
    for (const wall of scene.walls.contents) {
      const lock = lockOf(wall);
      if (lock?.enabled !== true || !validLevel(lock.minimumClearance)) continue;
      const name = lock.label?.trim() || t("DoorNumber", { id: wall.id.slice(-6).toUpperCase() });
      doors.push({ id: wall.id, name, level: lock.minimumClearance, typeIds: lock.acceptedTypeIds ?? [] });
    }
    doors.sort((a, b) => a.name.localeCompare(b.name));
    const groups = new Map();
    for (const door of doors) {
      for (const id of new Set(door.typeIds)) {
        if (!groups.has(id)) groups.set(id, { id: scene.id, name: scene.name, doors: [] });
        groups.get(id).doors.push({ id: door.id, name: door.name, level: door.level, sceneId: scene.id });
      }
    }
    for (const [id, group] of groups) {
      if (!index.has(id)) index.set(id, []);
      index.get(id).push(group);
    }
  }
  return index;
}

export function compatibleDoors(card, accessTypeExists, viewedSceneId) {
  if (!accessTypeExists || !validLevel(card.level)) return { count: 0, groups: [] };
  byType ??= indexDoors();
  let count = 0;
  const groups = (byType.get(card.typeId) ?? []).flatMap(scene => {
    const doors = scene.doors.filter(door => card.level >= door.level);
    count += doors.length;
    return doors.length ? [{ ...scene, doors, canLocate: scene.id === viewedSceneId }] : [];
  });
  return { count, groups };
}

export function watchDoorReferences(onChange) {
  let scheduled = false;
  const invalidate = () => {
    byType = undefined;
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; onChange(); });
  };
  const flagScope = `flags.${DATA_SCOPE}`;
  for (const event of ["createWall", "deleteWall", "createScene", "deleteScene"]) Hooks.on(event, invalidate);
  Hooks.on("updateWall", (_wall, changes) => {
    if ("door" in changes || changes.flags?.[DATA_SCOPE]
      || Object.keys(changes).some(key => key === flagScope || key.startsWith(`${flagScope}.`))) invalidate();
  });
  Hooks.on("updateScene", (_scene, changes) => { if ("name" in changes || "walls" in changes) invalidate(); });
}
