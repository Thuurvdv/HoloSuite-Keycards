import { lockOf, t, template } from "./constants.mjs";
import { assignCard, cards, deleteCard, deleteType, saveCard, saveCardDesign, saveType, typeDependencies, types, validImagePath } from "./store.mjs";
import { classificationIcons, classificationStyle } from "./classifications.mjs";
import { compatibleDoors } from "./references.mjs";
import { canUploadImage, filePicker, imageAccept, uploadCardImage } from "./images.mjs";
import { resolveLinkedItem } from "./inventory.mjs";
import { cardView, choices, loadSecurityTemplates, SecurityWindow } from "./security-window.mjs";
import { bindDesigner, CARD_HEIGHT, CARD_WIDTH, cardFace, readDesign } from "./card-design.mjs";

const { DialogV2 } = foundry.applications.api;
const actors = (include = () => true) => game.actors.contents.filter(include).sort((a, b) => a.name.localeCompare(b.name));
const formState = form => JSON.stringify([...new FormData(form)]);

export class CredentialsApp extends SecurityWindow {
  static DEFAULT_OPTIONS = { id: "hsc-credentials",
    position: { width: 820, height: 590 } };
  static PARTS = { body: { template: template("credentials"), scrollable: [".hsc-index", ".hsc-editor", ".hsc-type-screen", ".hsc-designer"] } };

  tab = "cards";
  selection = null;
  actorId = null;
  showOtherActors = false;
  query = "";
  typeId = "";
  editingType = false;

  get title() { return t("Manager"); }

  async _prepareContext() {
    await loadSecurityTemplates();
    const base = { canUpload: canUploadImage(), imageAccept };

    const access = types();
    const all = cards().map(cardView);
    if (this.tab === "designer") {
      const card = all.find(item => item.id === this.selection) ?? all[0];
      this.selection = card?.id ?? "";
      return { ...base, designer: true, face: card && cardFace(card),
        cards: choices(all, card?.id), cardWidth: CARD_WIDTH, cardHeight: CARD_HEIGHT };
    }
    if (this.tab === "types") {
      const accessType = access.find(type => type.id === this.typeId);
      const draftType = accessType ?? classificationStyle();
      const icons = Object.entries(classificationIcons).map(([id, label]) => ({ id, label: t(label) }));
      return { ...base, typeEditor: true, accessType, draftType, editingType: this.editingType,
        icons: choices(icons, draftType.icon),
        access: access.map(type => ({ ...type, editing: this.editingType && type.id === this.typeId,
          count: all.filter(card => card.typeId === type.id).length })) };
    }

    const references = card => compatibleDoors(card, access.some(type => type.id === card.typeId), globalThis.canvas?.scene?.id);
    const query = this.query.trim().toLowerCase();
    if (this.tab === "assignments") {
      const list = actors(actor => this.showOtherActors || actor.hasPlayerOwner);
      const actor = list.find(item => item.id === this.actorId) ?? list[0];
      this.actorId = actor?.id;
      const assigned = [];
      const available = [];
      if (actor) {
        for (const card of all) {
          const target = card.actorIds.includes(actor.id) ? assigned : available;
          if (target === assigned || !card.itemLink) target.push(card);
        }
      }
      const assignedWithDoors = assigned.map(card => ({ ...card, doors: references(card) }));
      const counts = new Map();
      for (const card of all) {
        for (const id of card.actorIds) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const entries = list.map(item => ({ id: item.id, name: item.name, image: item.img, count: counts.get(item.id) ?? 0,
        selected: item.id === this.actorId, search: item.name, filtered: !item.name.toLowerCase().includes(query) }));
      return { ...base, assignment: true, showOtherActors: this.showOtherActors,
        actor, assigned: assignedWithDoors, entries, query: this.query,
        available: available.map(card => ({ ...card, search: `${card.name} ${card.type}` })) };
    }

    if (this.selection === null) this.selection = all[0]?.id ?? "";
    const card = all.find(item => item.id === this.selection);
    if (!card) this.selection = "";
    const defaultType = access[0];
    const draft = card ?? { level: 0 };
    const entries = all.map(item => {
      const search = `${item.name} ${item.type} ${item.level}`;
      return { ...item, selected: item.id === this.selection, search, filtered: !search.toLowerCase().includes(query) };
    });
    const assignedActors = (card?.actorIds ?? []).map(id => game.actors.get(id)).filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
    return { ...base, cardEditor: true, card, draft, entries, assignedActors, query: this.query,
      doors: card && references(card),
      cardTypes: choices(access, card?.typeId ?? defaultType?.id) };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element.querySelector(".hsc-main");
    const designer = root.querySelector('[data-form="design"]');
    if (designer) {
      this.savedDesignState = formState(designer);
      bindDesigner(designer, validImagePath);
      designer.elements.designCard.addEventListener("change", async () => {
        const select = designer.elements.designCard;
        const next = select.value;
        select.value = this.selection;
        await this.perform(null, async () => {
          if (!await this.discardDraft()) return;
          this.selection = next;
          await this.render();
          this.element.querySelector('[name="designCard"]')?.focus();
        });
      });
    }
    for (const input of root.querySelectorAll("[data-upload-image]")) {
      const control = input.previousElementSibling;
      control.addEventListener("click", () => input.click());
      input.addEventListener("change", () => {
        const file = input.files[0];
        input.value = "";
        if (!file) return;
        void this.perform(control, async () => {
          input.form.elements.image.value = await uploadCardImage(file);
          input.form.elements.image.dispatchEvent(new Event("input", { bubbles: true }));
        });
      });
    }
    const search = root.querySelector("[data-index-search]");
    const filter = () => {
      this.query = search.value;
      const query = this.query.trim().toLowerCase();
      const rows = root.querySelectorAll("[data-search]");
      for (const row of rows) {
        row.hidden = !row.dataset.search.toLowerCase().includes(query);
      }
      const empty = root.querySelector("[data-no-matches]");
      if (empty) empty.hidden = [...rows].some(row => !row.hidden);
    };
    if (search) {
      search.addEventListener("input", filter);
      filter();
    }
    const pickerSearch = root.querySelector("[data-picker-search]");
    const pickerToggle = root.querySelector("[data-picker-toggle]");
    const picker = root.querySelector(".hsc-picker");
    const setPicker = open => {
      picker.hidden = !open;
      pickerToggle.setAttribute("aria-expanded", String(open));
      (open ? pickerSearch : pickerToggle).focus();
    };
    pickerToggle?.addEventListener("click", () => setPicker(picker.hidden));
    pickerSearch?.addEventListener("input", () => {
      const query = pickerSearch.value.trim().toLowerCase();
      const options = root.querySelectorAll("[data-picker-option]");
      for (const option of options) option.hidden = !option.dataset.pickerOption.toLowerCase().includes(query);
      root.querySelector("[data-picker-empty]").hidden = [...options].some(option => !option.hidden);
    });
    const actorFilter = root.querySelector('[name="showOtherActors"]');
    actorFilter?.addEventListener("change", () => {
      this.showOtherActors = actorFilter.checked;
      void this.render();
    });
    root.addEventListener("click", event => {
      for (const menu of root.querySelectorAll("[data-row-actions][open]")) {
        if (!menu.contains(event.target)) menu.open = false;
      }
      const control = event.target.closest("button[data-command]");
      if (!control) return;
      void this.perform(control, () => this.command(control));
    });
    root.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      const menu = root.querySelector("[data-row-actions][open]");
      if (menu) {
        menu.open = false;
        menu.querySelector("summary").focus();
      } else if (picker && !picker.hidden) setPicker(false);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    root.addEventListener("submit", event => {
      event.preventDefault();
      const form = event.target;
      if (!form.reportValidity()) return;
      const control = event.submitter;
      void this.perform(control, async () => {
        const values = Object.fromEntries(new FormData(form));
        form.inert = true;
        try {
          if (form.dataset.form === "card") this.selection = await saveCard(this.selection, values);
          if (form.dataset.form === "design") await saveCardDesign(this.selection, values.image, readDesign(form));
          if (form.dataset.form === "type") {
            this.typeId = await saveType(this.typeId, values);
            this.editingType = false;
          }
          await this.render();
        } finally {
          form.inert = false;
        }
      });
    });
    const iconSelect = root.querySelector('[name="icon"]');
    iconSelect?.addEventListener("change", () => {
      root.querySelector("[data-type-icon]").className = `fa-solid ${iconSelect.value}`;
    });
    const form = root.querySelector('[data-form="card"]');
    this.savedFormState = form ? formState(form) : undefined;
    if (form && options.hscDraft) {
      for (const [name, value] of options.hscDraft) form.elements[name].value = value;
      this.syncLinkedItem(form);
    }
    form?.querySelector("[data-item-drop]").addEventListener("dragover", event => {
      if (event.dataTransfer.types.includes("text/plain")) event.preventDefault();
    });
    form?.querySelector("[data-item-drop]").addEventListener("drop", event => {
      event.preventDefault();
      event.stopPropagation();
      const editor = foundry.applications.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
      const data = editor.getDragEventData(event);
      void this.perform(null, async () => {
        const item = await resolveLinkedItem(data?.type === "Item" ? data.uuid : undefined);
        form.elements.itemUuid.value = item.uuid;
        form.elements.itemName.value = item.name;
        if (!form.elements.name.value) form.elements.name.value = item.name.slice(0, 100);
        this.syncLinkedItem(form);
      });
    });
    form?.querySelector("[data-unlink-item]").addEventListener("click", () => {
      form.elements.itemUuid.value = "";
      form.elements.itemName.value = "";
      this.syncLinkedItem(form);
    });
  }

  refreshReferences() {
    if (!this.rendered || this.busy || ["types", "designer"].includes(this.tab)) return;
    const form = this.element.querySelector('[data-form="card"]');
    const hscDraft = form && formState(form) !== this.savedFormState ? [...new FormData(form)] : undefined;
    return this.render({ hscDraft });
  }

  syncLinkedItem(form) {
    const item = form.elements.itemName.value;
    form.querySelector("[data-item-label]").textContent = item || t("DropLinkedItem");
    form.querySelector("[data-unlink-item]").hidden = !form.elements.itemUuid.value;
  }

  async discardDraft() {
    const design = this.element?.querySelector('[data-form="design"]');
    if (design) return formState(design) === this.savedDesignState || await this.confirm("DiscardDraft");
    const form = this.element?.querySelector('[data-form="card"]');
    return !form || formState(form) === this.savedFormState || await this.confirm("DiscardDraft");
  }

  async close(options) {
    if (this.busy || !await this.discardDraft()) return this;
    return super.close(options);
  }

  async confirm(message, data) {
    return DialogV2.confirm({ classes: ["hsc-window", "hsc-dialog"], window: { title: t("Title") },
      content: `<p>${t(message, data)}</p>`, rejectClose: false });
  }

  async command(control) {
    const { command, id } = control.dataset;
    if (command === "tab" && id === this.tab) return;
    if (command === "select" && this.tab === "cards" && id === this.selection) return;
    if (["tab", "select", "new", "duplicate"].includes(command) && !await this.discardDraft()) return;
    if (command === "tab") { this.tab = id; this.query = ""; this.editingType = false; }
    if (command === "select") {
      if (this.tab === "assignments") this.actorId = id;
      else this.selection = id;
    }
    if (command === "new") this.selection = "";
    if (command === "selectType") { this.typeId = id ?? ""; this.editingType = true; }
    if (command === "cancelType") this.editingType = false;
    if (command === "delete") {
      const card = cards().find(entry => entry.id === this.selection);
      if (!card || !await this.confirm("ConfirmDeleteCount", { count: card.actorIds.length })) return;
      await deleteCard(this.selection);
      this.selection = null;
    }
    if (command === "duplicate") {
      const card = cards().find(entry => entry.id === this.selection);
      if (!card) return;
      this.selection = await saveCard("", { ...card, name: t("Copy", { name: card.name.slice(0, 80) }),
        image: card.imagePath });
    }
    if (command === "unassign") await assignCard(id, this.actorId, false);
    if (command === "assign") await assignCard(id, this.actorId, true);
    if (command === "deleteType") {
      if (!id) return;
      const dependencies = typeDependencies(id);
      if (Object.values(dependencies).some(Boolean)) {
        const summary = t("TypeDependencies", dependencies);
        const terminal = dependencies.terminal ? ` ${t("TerminalDependency")}` : "";
        ui.notifications.warn(`${t("TypeInUse")} ${summary}${terminal}`);
        return;
      }
      if (!await this.confirm("ConfirmType")) return;
      await deleteType(id);
      this.typeId = "";
      this.editingType = false;
    }
    if (command === "locateDoor") {
      const wall = canvas.scene?.id === control.dataset.scene ? canvas.scene.walls.get(id) : null;
      if (!canvas.ready || !wall?.object || !lockOf(wall)?.enabled) throw new Error(t("DoorUnavailable"));
      const [ax, ay, bx, by] = wall.c;
      await canvas.animatePan({ x: (ax + bx) / 2, y: (ay + by) / 2 });
      return;
    }
    if (command === "browse") {
      const input = this.element.querySelector('[name="image"]');
      const Picker = filePicker();
      new Picker({ type: "image", current: input.value, callback: path => {
        if (!input.isConnected) return;
        input.value = path;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      } }).browse();
      return;
    }
    await this.render();
    if (command === "selectType") this.element.querySelector('[data-form="type"] [name="name"]')?.focus();
    if (command === "assign") this.element.querySelector("[data-picker-toggle]")?.focus();
  }
}
