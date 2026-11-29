import { ID, lockOf, secured, t } from "./constants.mjs";
import { cards, types } from "./store.mjs";
import { eligibleTokens } from "./doors.mjs";
import { requestDoor } from "./transport.mjs";
import { classificationStyle } from "./classifications.mjs";
import { choices, loadSecurityTemplates } from "./security-window.mjs";
import { WalletApp, walletFaces } from "./wallet.mjs";

export class ScannerApp extends WalletApp {
  static DEFAULT_OPTIONS = { id: "hsc-scanner", window: { title: "HOLOSECURITY.Checkpoint" } };

  constructor(wall, tokens, event) {
    super({ position: { left: Math.max(8, Math.min((event.clientX ?? 0) + 16, window.innerWidth - 376)),
      top: Math.max(8, Math.min((event.clientY ?? 0) + 12, window.innerHeight * .14 - 8)) } });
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
    const faces = available && token ? walletFaces(cards(token.document.actorId)) : [];
    const selectedCard = faces.find(card => card.id === this.pinnedId);
    if (this.pinnedId && !selectedCard) {
      if (available && !this.busy) this.result = undefined;
      this.pinnedId = undefined;
    }
    const access = types();
    const requirements = [...new Set(lock?.acceptedTypeIds ?? [])].map(id => {
      const type = access.find(option => option.id === id);
      return { ...classificationStyle(id, type), name: type?.name ?? t("Unavailable") };
    });
    const result = available || scanned ? this.result : "DoorUnavailable";
    return { scanner: true, wall: this.wall.id.slice(-6).toUpperCase(), tokens: choices(tokens.map(item => ({
      id: item.id, name: item.name === item.actor.name ? item.name
        : t("ActorAndToken", { actor: item.actor.name, token: item.name })
    })), this.tokenId), multipleTokens: tokens.length > 1, checkpointName: lock?.label,
    requirements, level: lock?.minimumClearance,
    reason: result ? t(result) : "", available, faces, selectedCard, token, result, scanned };
  }

  selectCard(id, name) {
    this.pinnedId = id;
    this.result = undefined;
    const form = this.element.querySelector(".hsc-scanner");
    const scan = form.querySelector("[data-scan-button]");
    const status = form.querySelector("[role=status]");
    scan.disabled = false;
    status.classList.remove("is-denied");
    status.textContent = t("ScanCardReady", { name });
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
      this.pinnedId = undefined;
      this.result = null;
      void this.render();
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (this.busy || this.result === "Granted" || !this.pinnedId || !this.tokenId || !fields) return;
      const cardId = this.pinnedId;
      const tokenId = this.tokenId;
      void this.perform(event.submitter, async () => {
        const status = form.querySelector("[role=status]");
        status.textContent = t("Scanning");
        status.classList.remove("is-denied");
        fields.disabled = true;
        try {
          this.result = await requestDoor("scan", this.wall, tokenId, cardId);
        } catch (error) {
          console.error(ID, error);
          this.result = "RequestFailed";
        } finally {
          fields.disabled = false;
        }
        if (!this.rendered) return;
        if (this.result === "Granted") {
          fields.disabled = true;
          for (const card of this.element.querySelectorAll("[data-wallet-card]")) card.disabled = true;
          status.classList.add("is-granted");
          status.textContent = t("Granted");
          this.dismissTimer = setTimeout(() => { if (this.rendered) void this.close(); }, 500);
        } else {
          this.pinnedId = undefined;
          await this.render();
          this.element.querySelector(".hsc-status")?.focus({ preventScroll: true });
        }
      });
    });
  }
}
