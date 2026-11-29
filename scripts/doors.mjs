import { DATA_SCOPE, gmAuthority, ID, LOCK, PATH, isDoor, lockOf, render, secured, t, template, validLevel } from "./constants.mjs";
import { applyPreset, deletePreset, presets, savePreset, typeExists, types } from "./store.mjs";
import { tokenEligible } from "./authorization.mjs";
import { requestDoor, serializeWall } from "./transport.mjs";

const flagPath = `flags.${DATA_SCOPE}.${LOCK}`;
const rendering = new WeakMap();
let texture;

export function eligibleTokens(wall) {
  if (canvas.scene?.id !== wall.parent.id) return [];
  return canvas.tokens.controlled.filter(token => tokenEligible(game.user, wall.parent, token.document, wall));
}

function presetControls(app, section, wall, bulkIds) {
  const picker = section.querySelector("[data-hsc-preset]");
  const name = section.querySelector("[data-hsc-preset-name]");
  const field = key => section.querySelector(`[name="${flagPath}.${key}"]`);
  const selected = () => presets().find(preset => preset.id === picker.value);
  const refresh = id => {
    picker.replaceChildren(new Option(t("ChoosePreset"), ""), ...presets().map(preset => new Option(preset.name, preset.id)));
    picker.value = id || "";
    sync();
  };
  const sync = () => {
    const preset = selected();
    if (name) name.value = preset?.name ?? "";
    for (const button of section.querySelectorAll("[data-hsc-preset-action]")) {
      button.disabled = button.dataset.hscPresetAction !== "save" && !preset;
    }
    const save = section.querySelector('[data-hsc-preset-action="save"]');
    if (save) save.textContent = t(preset ? "UpdatePreset" : "SavePreset");
  };
  const load = preset => {
    field("enabled").checked = true;
    field("typeId").value = preset.typeId;
    field("minimumClearance").value = preset.minimumClearance;
    field("autoRelock").checked = preset.autoRelock;
  };
  const confirm = message => foundry.applications.api.DialogV2.confirm({
    window: { title: t("LockPresets") }, content: `<p>${message}</p>`, rejectClose: false
  });
  let busy = false;
  picker.addEventListener("change", sync);
  name?.addEventListener("keydown", event => { if (event.key === "Enter") event.preventDefault(); });
  section.addEventListener("click", async event => {
    const button = event.target.closest("[data-hsc-preset-action]");
    if (!button || busy) return;
    const action = button.dataset.hscPresetAction;
    const preset = selected();
    if (action !== "save" && !preset) return;
    busy = true;
    try {
      if (action === "load") load(preset);
      if (action === "save") {
        const level = field("minimumClearance");
        if (!level.reportValidity()) return;
        const saved = await savePreset(preset?.id, name.value, {
          typeId: field("typeId").value, minimumClearance: level.valueAsNumber,
          autoRelock: field("autoRelock").checked
        });
        refresh(saved.id);
      }
      if (action === "delete" && await confirm(t("ConfirmPresetDelete"))) {
        await deletePreset(preset.id);
        refresh();
      }
      if (action === "bulk") {
        const ids = bulkIds ?? (canvas.scene === wall.parent
          ? (canvas.walls?.controlled ?? []).filter(item => isDoor(item.document)).map(item => item.id) : []);
        if (ids.length < 2) {
          ui.notifications.warn(t("SelectPresetDoors"));
          return;
        }
        if (!await confirm(t("ConfirmPresetBulk", { count: ids.length }))) return;
        const count = await applyPreset(preset.id, wall.parent, ids);
        ui.notifications.info(t("PresetApplied", { count }));
        await app.close();
      }
    } catch (error) {
      ui.notifications.warn(error.message);
    } finally {
      busy = false;
    }
  });
  sync();
}

function wallForm(app, html) {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const door = root?.querySelector?.('select[name="door"]');
  const wall = app.document ?? app.object;
  if (!door || !wall) return;
  const editTargets = Array.from(app.editTargets ?? []);
  const multiEdit = editTargets.length > 1;
  const bulkIds = multiEdit ? [...new Set(editTargets.map(target => target.id ?? target))]
    .filter(id => isDoor(wall.parent.walls.get(id))) : null;
  if (bulkIds && bulkIds.length < 2) return;
  const existing = root.querySelector(".hsc-door-config");
  if (existing) return;
  const job = Symbol();
  rendering.set(root, job);
  const current = lockOf(wall);
  void render(template("wall"), {
    prefix: flagPath, enabled: current?.enabled, level: current?.minimumClearance ?? 0, label: current?.label,
    presets: presets(), multiEdit,
    autoRelock: current?.autoRelock ?? true,
    types: types().map(type => ({ ...type, selected: type.id === current?.acceptedTypeIds?.[0] }))
  }).then(markup => {
    if (rendering.get(root) !== job) return;
    const holder = document.createElement("template");
    holder.innerHTML = markup.trim();
    const section = holder.content.firstElementChild;
    const state = root.querySelector('[name="ds"]');
    const anchor = state?.closest("fieldset") ?? door.closest(".form-group") ?? door;
    anchor.after(section);
    presetControls(app, section, wall, bulkIds);
    const sync = () => {
      section.hidden = !multiEdit && Number(door.value) === CONST.WALL_DOOR_TYPES.NONE;
      section.disabled = section.hidden;
      app.setPosition?.({ height: "auto" });
    };
    door.addEventListener("change", sync);
    sync();
  }).catch(error => console.error(ID, error));
}

function configure(wall, changes) {
  const patch = foundry.utils.expandObject(changes);
  const scope = patch.flags?.[DATA_SCOPE];
  const form = scope?.[LOCK];
  const current = lockOf(wall);
  const states = CONST.WALL_DOOR_STATES;
  const nextDoor = Number(patch.door ?? wall.door);
  if (nextDoor === CONST.WALL_DOOR_TYPES.NONE && current?.enabled) {
    foundry.utils.setProperty(changes, `flags.${DATA_SCOPE}.-=${LOCK}`, null);
    return;
  }
  if (!form) return;
  // Foundry supplies expanded document changes to preUpdateWall.
  const enabled = form.enabled ?? current?.enabled ?? false;
  if (!enabled) {
    delete changes.flags[DATA_SCOPE][LOCK];
    if (current) changes.flags[DATA_SCOPE][`-=${LOCK}`] = null;
    return;
  }
  const typeId = form.typeId ?? form.acceptedTypeIds?.[0] ?? current?.acceptedTypeIds?.[0];
  const minimumClearance = Number(form.minimumClearance ?? current?.minimumClearance);
  if (nextDoor === CONST.WALL_DOOR_TYPES.NONE || !typeExists(typeId) || !validLevel(minimumClearance)) {
    ui.notifications.warn(t("InvalidDoor"));
    return false;
  }
  const autoRelock = form.autoRelock ?? current?.autoRelock ?? true;
  const label = String(form.label ?? current?.label ?? "").trim().slice(0, 60);
  const changed = !current?.enabled || current.acceptedTypeIds?.[0] !== typeId
    || current.minimumClearance !== minimumClearance || current.autoRelock !== autoRelock;
  changes.flags[DATA_SCOPE][LOCK] = { enabled: true, acceptedTypeIds: [typeId], minimumClearance,
    autoRelock, label };
  if (changed) changes.ds = states.LOCKED;
}

export function registerDoorHooks() {
  Hooks.on("renderWallConfig", wallForm);
  Hooks.on("preUpdateWall", (wall, changes, options, userId) => {
    if (!game.users.get(userId)?.isGM) return;
    const states = CONST.WALL_DOOR_STATES;
    const lock = lockOf(wall);
    // Native GM clicks include a sound option. Alt-click and the wall sheet remain manual overrides.
    if (options.sound === true && changes.ds === states.CLOSED && wall.ds === states.OPEN
      && lock?.enabled && lock.autoRelock) changes.ds = states.LOCKED;
    return configure(wall, changes);
  });
  Hooks.on("updateWall", (wall, changes, _options, userId) => {
    if (changes.flags?.[DATA_SCOPE] && !("ds" in changes) && !("door" in changes) && isDoor(wall)) {
      void wall.object?.doorControl?.draw();
    }
    // Also secure a door closed by Foundry's normal player update path, such as a macro.
    const states = CONST.WALL_DOOR_STATES;
    if (changes.ds !== states.CLOSED || game.users.get(userId)?.isGM
      || gmAuthority()?.id !== game.user.id || !lockOf(wall)?.enabled || !lockOf(wall)?.autoRelock) return;
    void serializeWall(wall.parent.id, wall.id, async () => {
      const current = wall.parent.walls.get(wall.id);
      const lock = lockOf(current);
      if (gmAuthority()?.id === game.user.id && current?.ds === states.CLOSED && lock?.enabled && lock.autoRelock) {
        await current.update({ ds: states.LOCKED });
      }
    }).catch(error => console.error(ID, error));
  });
}

export function installDoorControls(openScanner) {
  const container = foundry.canvas?.containers?.DoorControl
    ?? (typeof DoorControl === "function" ? DoorControl : CONFIG.Canvas.doorControlClass);
  const proto = container?.prototype;
  if (typeof proto?._onMouseDown !== "function" || typeof proto?._getTexture !== "function") return false;
  const click = proto._onMouseDown;
  const icon = proto._getTexture;
  const reader = function (native, event) {
    const wall = this.wall?.document;
    const lock = lockOf(wall);
    if (event.button !== 0 || game.user.isGM || !lock?.enabled || !game.user.can("WALL_DOORS") || game.paused) {
      return native(event);
    }
    const scanning = secured(wall);
    const closing = wall.ds === CONST.WALL_DOOR_STATES.OPEN && lock.autoRelock;
    if (!scanning && !closing) return native(event);
    event.stopPropagation();
    const tokens = eligibleTokens(wall);
    if (!tokens.length) return ui.notifications.warn(t("NoToken"));
    if (scanning) return void openScanner(wall, tokens, event).catch(error => console.error(ID, error));
    void requestDoor("close", wall, tokens[0].id).then(code => {
      if (code !== "Closed") ui.notifications.warn(t(code));
    });
  };
  const getReader = function (...args) {
    return (secured(this.wall?.document) && texture) || icon.apply(this, args);
  };
  if (game.modules.get("lib-wrapper")?.active && globalThis.libWrapper) {
    const target = foundry.canvas?.containers?.DoorControl ? "foundry.canvas.containers.DoorControl" : "DoorControl";
    libWrapper.register(ID, `${target}.prototype._onMouseDown`, function (wrapped, event) {
      return reader.call(this, wrapped, event);
    }, "MIXED");
    libWrapper.register(ID, `${target}.prototype._getTexture`, function (wrapped, ...args) {
      return (secured(this.wall?.document) && texture) || wrapped(...args);
    }, "MIXED");
  } else {
    proto._onMouseDown = function (event) { return reader.call(this, click.bind(this), event); };
    proto._getTexture = getReader;
  }
  return true;
}

export async function loadReader() {
  const loader = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
  if (!loader) return;
  texture = await loader(`${PATH}/assets/reader.svg`);
  for (const wall of canvas.walls?.placeables ?? []) if (secured(wall.document)) void wall.doorControl?.draw();
}
