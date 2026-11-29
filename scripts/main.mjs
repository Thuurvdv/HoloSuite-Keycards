import { gmAuthority, ID, owns, t } from "./constants.mjs";
import { CredentialsApp } from "./apps.mjs";
import { WalletApp } from "./wallet.mjs";
import { ScannerApp } from "./scanner.mjs";
import { cards, registerSettings, reconcileOwnership, types, watchCards } from "./store.mjs";
import { checkActorKeycard } from "./authorization.mjs";
import { installDoorControls, loadReader, registerDoorHooks } from "./doors.mjs";
import { requestTerminalScan, startTransport } from "./transport.mjs";
import { watchDoorReferences } from "./references.mjs";

let app;
let scanner;
let started = false;

function start(api) {
  if (started || !api?.registerApp) return;
  started = true;
  api.registerApp({ id: ID, title: t("Launcher"), description: t("LauncherDescription"),
    icon: "fa-solid fa-id-card", playerVisible: true, premium: false, open: () => {
      app ??= game.user.isGM ? new CredentialsApp() : new WalletApp();
      if (app.rendered) { app.bringToFront(); return app; }
      return app.render({ force: true });
    } });
  watchCards();
  game.modules.get(ID).api = {
    getAccessTypes: types,
    getOwnedKeycards: () => game.actors.contents.filter(actor => owns(actor, game.user))
      .map(actor => ({ actorId: actor.id, actorName: actor.name,
        cards: cards(actor.id).map(({ id, name, type, level }) => ({ id, name, type, level })) }))
      .filter(actor => actor.cards.length).sort((a, b) => a.actorName.localeCompare(b.actorName)),
    checkActorKeycard,
    requestTerminalScan
  };
  Hooks.on(`${ID}.changed`, () => {
    if (app?.rendered && !game.user.isGM) void app.render();
    if (game.user.isGM && app?.tab === "assignments") void app.refreshReferences()?.catch(error => console.error(ID, error));
    void scanner?.refresh()?.catch(error => console.error(ID, error));
  });
  startTransport();
  registerDoorHooks();
  const refreshReferences = () => {
    if (game.user.isGM) void app?.refreshReferences()?.catch(error => console.error(ID, error));
  };
  if (game.user.isGM) watchDoorReferences(refreshReferences);
  if (!installDoorControls(async (wall, tokens, event) => {
    if (scanner?.busy) return;
    const next = new ScannerApp(wall, tokens, event);
    const previous = scanner;
    scanner = next;
    await previous?.close();
    if (scanner === next) await next.render({ force: true });
  })) ui.notifications.warn(t("DoorCompatibility"));
  const texture = () => void loadReader().catch(error => console.error(ID, error));
  texture();
  Hooks.on("canvasReady", texture);
  Hooks.on("canvasReady", refreshReferences);
  const refreshScanner = wall => {
    if (scanner?.wall.id === wall.id && scanner.wall.parent.id === wall.parent.id) {
      void scanner.refresh()?.catch(error => console.error(ID, error));
    }
  };
  Hooks.on("updateWall", refreshScanner);
  Hooks.on("deleteWall", refreshScanner);
  Hooks.on("canvasTearDown", () => { void scanner?.close(); scanner = null; });
  const reconcile = () => {
    if (gmAuthority()?.id === game.user.id) void reconcileOwnership().catch(error => console.error(ID, error));
  };
  reconcile();
  Hooks.on("userConnected", reconcile);
}

Hooks.once("init", registerSettings);
Hooks.once("ready", () => {
  const core = game.modules.get("holosuite-core");
  if (core?.active) {
    start(core.api ?? game.holosuite ?? globalThis.HoloSuiteCoreApi);
    if (!started) Hooks.once("holosuite-core.apiReady", start);
  }
  if (!started) setTimeout(() => { if (!started) ui.notifications.warn(t("CoreRequired")); }, 1000);
});
