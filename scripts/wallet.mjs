import { owns, t, template } from "./constants.mjs";
import { cardFace } from "./card-design.mjs";
import { canUploadImage, imageAccept, uploadPersonalCardImage } from "./images.mjs";
import { cardView, loadSecurityTemplates, SecurityWindow } from "./security-window.mjs";
import { cards } from "./store.mjs";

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
      slot.querySelector("[data-face-artwork]").addEventListener("error", event => {
        event.currentTarget.setAttribute("hidden", "");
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

  async close(options) {
    this.pinnedId = undefined;
    return super.close(options);
  }
}
