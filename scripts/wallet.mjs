import { owns, t, template } from "./constants.mjs";
import { cardFace } from "./card-design.mjs";
import { canUploadImage, imageAccept, uploadPersonalCardImage } from "./images.mjs";
import { cardView, loadSecurityTemplates, SecurityWindow } from "./security-window.mjs";
import { cards, types } from "./store.mjs";
import { classificationStyle } from "./classifications.mjs";

export const walletFaces = credentials => credentials.map(card => cardFace(cardView(card)));

export class WalletApp extends SecurityWindow {
  static DEFAULT_OPTIONS = {
    id: "hsc-player-wallet", classes: ["hsc-player-wallet"],
    position: { width: 364, height: "auto" }, window: { resizable: false }
  };

  static PARTS = { wallet: { template: template("wallet"), scrollable: [".hsc-wallet-scroll"] } };

  get title() { return t("Title"); }

  async _prepareContext() {
    await loadSecurityTemplates();
    const owned = new Set(game.actors.contents.filter(actor => owns(actor, game.user)).map(actor => actor.id));
    const faces = walletFaces(cards().filter(card => card.actorIds.some(id => owned.has(id))));
    return { faces, canUpload: canUploadImage(), imageAccept,
      empty: t(owned.size ? "NoCredentialsIssued" : "WalletNoActors") };
  }

  selectCard(id) {
    this.pinnedId = this.pinnedId === id ? undefined : id;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const wallet = this.element.querySelector(".hsc-wallet-scroll");
    const slots = Array.from(wallet.querySelectorAll("[data-wallet-slot]"));
    const close = wallet.querySelector("[data-wallet-close]");
    this.bindWalletDrag(wallet.querySelector("[data-wallet-drag]"));
    let hovered;
    let focused;
    let pinned = slots.find(slot => slot.dataset.walletSlot === this.pinnedId);
    const reveal = () => {
      const active = hovered ?? focused ?? pinned;
      for (const slot of slots) {
        const selected = slot === active;
        const card = slot.querySelector("[data-wallet-card]");
        slot.classList.toggle("is-revealed", selected);
        card.setAttribute("aria-expanded", String(selected));
        if (context.scanner) card.setAttribute("aria-pressed", String(slot === pinned));
        const upload = slot.querySelector("[data-personal-art]");
        if (upload) upload.hidden = !selected || slot !== pinned;
      }
    };
    for (const slot of slots) {
      const card = slot.querySelector("[data-wallet-card]");
      const upload = slot.querySelector("[data-personal-art]");
      const input = slot.querySelector("[data-personal-file]");
      slot.addEventListener("pointerenter", event => {
        if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
        hovered = slot;
        reveal();
      });
      slot.addEventListener("pointerleave", () => {
        if (hovered === slot) hovered = undefined;
        if (focused === slot && !slot.querySelector(":focus-visible")) focused = undefined;
        reveal();
      });
      slot.addEventListener("focusin", () => {
        hovered = undefined;
        focused = slot;
        reveal();
      });
      slot.addEventListener("focusout", event => {
        if (focused !== slot || slot.contains(event.relatedTarget)) return;
        focused = undefined;
        reveal();
      });
      card.addEventListener("click", () => {
        if (this.busy) return;
        this.selectCard(slot.dataset.walletSlot, card.getAttribute("aria-label"));
        pinned = this.pinnedId === slot.dataset.walletSlot ? slot : undefined;
        reveal();
      });
      upload?.addEventListener("click", () => input.click());
      input?.addEventListener("change", () => {
        const file = input.files[0];
        input.value = "";
        if (!file) return;
        void this.perform(upload, async () => {
          const id = slot.dataset.walletSlot;
          await uploadPersonalCardImage(id, file);
          if (!this.rendered) return;
          this.pinnedId = id;
          await this.render();
          this.element.querySelector(`[data-wallet-slot="${CSS.escape(this.pinnedId)}"] [data-wallet-card]`)?.focus();
        });
      });
    }
    reveal();
    close.addEventListener("click", () => void this.close());
    wallet.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    });
    if (options.isFirstRender) wallet.focus({ preventScroll: true });
  }

  bindWalletDrag(handle) {
    let drag;
    handle.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      this.bringToFront();
      handle.setPointerCapture(event.pointerId);
      const { left, top } = this.position;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top };
    });
    handle.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      this.setPosition({ left: drag.left + event.clientX - drag.x, top: drag.top + event.clientY - drag.y });
    });
    handle.addEventListener("lostpointercapture", () => { drag = undefined; });
  }

  async close(options) {
    this.pinnedId = undefined;
    return super.close(options);
  }
}

export class ScanWalletApp extends WalletApp {
  requirementLabels(typeIds = []) {
    const access = new Map(types().map(type => [type.id, type]));
    return [...new Set(typeIds)].map(id => {
      const type = access.get(id);
      return { ...classificationStyle(id, type), name: type?.name ?? t("Unavailable") };
    });
  }

  selectCard(id, name) {
    this.pinnedId = id;
    const form = this.element.querySelector(".hsc-scanner");
    const scan = form.querySelector("[data-scan-button]");
    const status = form.querySelector("[role=status]");
    scan.disabled = false;
    status.classList.remove("is-denied");
    status.textContent = t("ScanCardReady", { name });
  }
}
