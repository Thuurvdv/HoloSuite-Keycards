import { ID, owns, t } from "./constants.mjs";
import { choices, loadSecurityTemplates } from "./security-window.mjs";
import { cards, types } from "./store.mjs";
import { requestCredentialScan, validScanRequirements } from "./transport.mjs";
import { ScanWalletApp, walletFaces } from "./wallet.mjs";

let activePicker;

export function openCredentialPicker(actor, requirements, { label } = {}) {
  const actorId = typeof actor === "string" ? actor : actor?.id ?? null;
  return openPicker([actorId], requirements, { label, showPresentingActor: true });
}

export function openScanWallet(actorIds, requirements, { label, scan } = {}) {
  return openPicker(actorIds, requirements, { label, scan });
}

async function openPicker(actorIds, requirements, options) {
  if (!validScanRequirements(requirements)) {
    throw new TypeError("Keycard requirements need acceptedTypeIds and a minimumClearance from 0 to 10.");
  }
  const acceptedTypeIds = [...new Set(requirements.acceptedTypeIds)];
  const knownTypes = new Set(types().map(type => type.id));
  if (!acceptedTypeIds.every(id => knownTypes.has(id))) {
    throw new TypeError("Keycard requirements contain an unknown access type ID.");
  }
  const actorId = actorIds[0] ?? null;
  if (activePicker) return { code: "Busy", actorId, cardId: null };
  const owned = [...new Set(actorIds)].filter(id => id && owns(game.actors.get(id), game.user));
  if (!owned.length) return { code: "Unassigned", actorId, cardId: null };
  const available = owned.filter(id => cards(id).length);
  if (!available.length) return { code: "NoCredentials", actorId: owned[0], cardId: null };

  const picker = new CredentialPicker(available, { acceptedTypeIds, minimumClearance: requirements.minimumClearance }, options);
  activePicker = picker;
  try { return await picker.open(); }
  finally { activePicker = undefined; }
}

export function refreshCredentialPicker() {
  if (activePicker?.rendered && !activePicker.busy && !activePicker.outcome) return activePicker.render();
}

class CredentialPicker extends ScanWalletApp {
  static DEFAULT_OPTIONS = { id: "hsc-credential-picker" };

  constructor(actorIds, requirements, { label, scan, showPresentingActor }) {
    super();
    this.actorIds = actorIds;
    this.actorId = actorIds[0];
    this.requirements = requirements;
    this.label = label;
    this.showPresentingActor = showPresentingActor;
    this.requestScan = scan ?? ((actorId, cardId) => requestCredentialScan(actorId, cardId, requirements));
    this.completion = new Promise(resolve => { this.resolve = resolve; });
  }

  async open() {
    try { await this.render({ force: true }); }
    catch (error) {
      console.error(ID, error);
      this.outcome ??= { code: "RequestFailed", actorId: this.actorId, cardId: null };
      await this.close();
    }
    return this.completion;
  }

  async _prepareContext() {
    await loadSecurityTemplates();
    const actors = this.actorIds.map(id => game.actors.get(id)).filter(actor => owns(actor, game.user));
    const actor = actors.find(candidate => candidate.id === this.actorId) ?? actors[0];
    if (actor?.id !== this.actorId) this.pinnedId = undefined;
    this.actorId = actor?.id ?? null;
    const faces = actor ? walletFaces(cards(this.actorId)) : [];
    const selectedCard = faces.find(card => card.id === this.pinnedId);
    this.pinnedId = selectedCard?.id;
    return {
      scanner: true, available: true, checkpointName: this.label || t("Checkpoint"),
      presentingActorName: this.showPresentingActor ? actor?.name : undefined,
      presenters: choices(actors.map(({ id, name }) => ({ id, name })), this.actorId),
      presenterLabel: actors.length > 1 ? t("PresentingActor") : undefined,
      requirements: this.requirementLabels(this.requirements.acceptedTypeIds),
      level: this.requirements.minimumClearance, faces, selectedCard,
      emptyMessage: t(actor ? "Empty" : "ScanActorUnavailable")
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const form = this.element.querySelector(".hsc-scanner");
    if (this.busy) this.updateScanFeedback(form);
    form.elements.presenter?.addEventListener("change", () => {
      if (this.busy || this.outcome) return;
      this.actorId = form.elements.presenter.value;
      this.pinnedId = undefined;
      void this.render();
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (this.busy || this.outcome || !this.pinnedId) return;
      this.busy = true;
      this.updateScanFeedback(form);
      void this.scan(this.pinnedId);
    });
  }

  async scan(cardId) {
    let code;
    try { code = await this.requestScan(this.actorId, cardId); }
    catch (error) { console.error(ID, error); code = "RequestFailed"; }
    if (this.outcome) return;

    this.outcome = { code, actorId: this.actorId, cardId };
    this.updateScanFeedback(this.element.querySelector(".hsc-scanner"));
    this.dismissTimer = setTimeout(() => { void this.close(); }, 650);
  }

  updateScanFeedback(form) {
    form.querySelector("[data-scanner-fields]").disabled = true;
    const status = form.querySelector("[role=status]");
    const code = this.outcome?.code;
    if (!code) {
      status.textContent = t("Scanning");
      return;
    }
    const message = { NoGM: "ScanNoGM", Timeout: "ScanTimeout", WrongType: "ScanWrongType",
      TerminalUnavailable: "ScanTargetUnavailable", TerminalDenied: "Denied" }[code] ?? code;
    status.classList.add(code === "Granted" ? "is-granted" : "is-denied");
    status.textContent = t(message);
  }

  close(options) {
    if (this.closing) return this.closing;
    clearTimeout(this.dismissTimer);
    this.outcome ??= { code: "Cancelled", actorId: this.actorId, cardId: null };
    this.closing = super.close(options).catch(error => console.error(ID, error))
      .finally(() => this.resolve(this.outcome));
    return this.closing;
  }
}
