import { DATA_SCOPE, lockOf, t, validLevel } from "./constants.mjs";
import { accessClearances } from "./hierarchy.mjs";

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

export function compatibleDoors(card, accessTypeExists, viewedSceneId, hierarchy) {
  const clearances = accessClearances(card, hierarchy, accessTypeExists);
  byType ??= indexDoors();
  const matches = new Map();
  for (const [typeId, level] of clearances) {
    if (!validLevel(level)) continue;
    for (const scene of byType.get(typeId) ?? []) {
      for (const door of scene.doors) {
        if (level < door.level) continue;
        if (!matches.has(scene.id)) matches.set(scene.id, { id: scene.id, name: scene.name, doors: new Map() });
        matches.get(scene.id).doors.set(door.id, door);
      }
    }
  }
  const groups = [...matches.values()].sort((a, b) => a.name.localeCompare(b.name)).map(scene => ({
    ...scene, canLocate: scene.id === viewedSceneId,
    doors: [...scene.doors.values()].sort((a, b) => a.name.localeCompare(b.name))
  }));
  return { count: groups.reduce((count, group) => count + group.doors.length, 0), groups };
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
