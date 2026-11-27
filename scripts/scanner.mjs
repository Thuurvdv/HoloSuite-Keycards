import { ID, lockOf, secured, t, template } from "./constants.mjs";
import { cards, types } from "./store.mjs";
import { eligibleTokens } from "./doors.mjs";
import { requestDoor } from "./transport.mjs";
import { classificationStyle } from "./classifications.mjs";
import { cardView, choices, loadSecurityTemplates, SecurityWindow } from "./security-window.mjs";

export class ScannerApp extends SecurityWindow {
  static DEFAULT_OPTIONS = { id: "hsc-scanner", window: { title: "HOLOSECURITY.Checkpoint", resizable: false },
    position: { width: 410, height: "auto" } };
  static PARTS = { body: { template: template("scanner") } };

  constructor(wall, tokens, event) {
    super({ position: { left: Math.max(8, Math.min((event.clientX ?? 0) + 16, window.innerWidth - 420)),
      top: Math.max(8, Math.min((event.clientY ?? 0) + 12, window.innerHeight - 490)) } });
    this.wall = wall;
    this.tokenId = tokens[0]?.id;
    this.allowed = new Set(tokens.map(token => token.id));
  }

  async _prepareContext() {
    await loadSecurityTemplates();
    const wall = this.wall.parent.walls.get(this.wall.id);
    const lock = lockOf(wall);
    const available = secured(wall) && canvas.scene?.id === wall.parent.id;
    const scanned = this.result === "Granted";
    const tokens = wall ? eligibleTokens(wall).filter(token => this.allowed.has(token.id)) : [];
    const token = tokens.find(item => item.id === this.tokenId) ?? tokens[0];
    this.tokenId = token?.id;
    const credentials = available && token ? cards(token.document.actorId).map(cardView) : [];
    if (!credentials.some(card => card.id === this.cardId)) {
      if (available && this.cardId && !this.busy) this.result = undefined;
      this.cardId = credentials[0]?.id;
    }
    const access = types();
    const requirements = [...new Set(lock?.acceptedTypeIds ?? [])].map(id => {
      const type = access.find(option => option.id === id);
      return { ...classificationStyle(id, type), name: type?.name ?? t("Unavailable") };
    });
    const result = available || scanned ? this.result : "DoorUnavailable";
    return { wall: this.wall.id.slice(-6).toUpperCase(), tokens: choices(tokens.map(item => ({
      id: item.id, name: item.name === item.actor.name ? item.name
        : t("ActorAndToken", { actor: item.actor.name, token: item.name })
    })), this.tokenId), checkpointName: lock?.label,
    requirements, level: lock?.minimumClearance,
    reason: result ? t(result) : "", available,
    cards: choices(credentials, this.cardId), token, result, scanned };
  }

  refresh() {
    if (this.rendered && !this.busy && this.result !== "Granted") return this.render();
  }

  async close(options) {
    clearTimeout(this.dismissTimer);
    return super.close(options);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const form = this.element.querySelector(".hsc-scanner");
    const fields = form.querySelector("[data-scanner-fields]");
    form.elements.token?.addEventListener("change", () => {
      this.tokenId = form.elements.token.value;
      this.cardId = undefined;
      this.result = null;
      void this.render();
    });
    fields?.addEventListener("change", event => {
      if (event.target.name !== "card") return;
      this.cardId = event.target.value;
      if (this.result && this.result !== "Granted") {
        this.result = undefined;
        const status = form.querySelector("[role=status]");
        status.classList.remove("is-denied");
        status.textContent = t("Ready");
      }
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (this.busy || this.result === "Granted" || !this.cardId || !this.tokenId || !fields) return;
      void this.perform(event.submitter, async () => {
        const status = form.querySelector("[role=status]");
        status.textContent = t("Scanning");
        status.classList.remove("is-denied");
        form.classList.add("is-scanning");
        fields.disabled = true;
        try {
          this.result = await requestDoor("scan", this.wall, this.tokenId, this.cardId);
        } catch (error) {
          console.error(ID, error);
          this.result = "RequestFailed";
        } finally {
          fields.disabled = false;
          form.classList.remove("is-scanning");
        }
        if (!this.rendered) return;
        if (this.result === "Granted") {
          fields.disabled = true;
          status.classList.add("is-granted");
          status.textContent = t("Granted");
          this.dismissTimer = setTimeout(() => { if (this.rendered) void this.close(); }, 500);
        } else {
          await this.render();
          this.element.querySelector("[data-scan-button]")?.focus();
        }
      });
    });
  }
}
