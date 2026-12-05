import { template } from "./constants.mjs";
import { cardImage } from "./images.mjs";
import { fitCardText } from "./card-design.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const Base = HandlebarsApplicationMixin(ApplicationV2);
let credentialPartial;
export const loadSecurityTemplates = () => credentialPartial ??=
  (foundry.applications?.handlebars?.loadTemplates ?? globalThis.loadTemplates)({
    "hsc-credential": template("credential"), "hsc-door-references": template("door-references"),
    "hsc-card-face": template("card-face"), "hsc-card-designer": template("card-designer"),
    "hsc-scan-controls": template("scanner")
  })
    .catch(error => { credentialPartial = undefined; throw error; });
export const choices = (entries, id) => entries.map(item => ({ ...item, selected: item.id === id }));
export const cardView = card => ({ ...card, image: cardImage(card) });

export class SecurityWindow extends Base {
  static DEFAULT_OPTIONS = {
    classes: ["hsc-window", "hsc-workspace"], window: { resizable: true, minimizable: false }
  };

  _onRender(context, options) {
    super._onRender(context, options);
    for (const face of this.element.querySelectorAll("[data-card-face]")) fitCardText(face);
    for (const image of this.element.querySelectorAll("[data-face-artwork], [data-face-profile]")) {
      image.addEventListener("error", () => image.setAttribute("hidden", ""));
    }
    for (const image of this.element.querySelectorAll("[data-card-image], [data-portrait-image]")) {
      image.addEventListener("error", () => { image.hidden = true; });
      if (image.getAttribute("src") && image.complete && !image.naturalWidth) image.hidden = true;
    }
  }

  async perform(control, operation) {
    if (this.busy) return;
    this.busy = true;
    if (control) control.disabled = true;
    try { await operation(); }
    catch (error) { ui.notifications.error(error.message); }
    finally {
      this.busy = false;
      if (control) control.disabled = false;
    }
  }
}
