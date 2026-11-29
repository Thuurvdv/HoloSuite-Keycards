import { t } from "./constants.mjs";

export const CARD_WIDTH = 320;
export const CARD_HEIGHT = 196;

const labels = {
  name: { label: "Name", x: 94, y: 20 },
  type: { label: "TypeLabel", x: 94, y: 67 },
  level: { label: "Clearance", x: 225, y: 159 }
};

const coordinate = (value, fallback, edge) =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(edge, value))) : fallback;

export function cardDesign(value) {
  return Object.fromEntries(Object.entries(labels).map(([key, defaults]) => {
    const entry = value?.[key];
    return [key, {
      visible: entry?.visible !== false,
      x: coordinate(entry?.x, defaults.x, CARD_WIDTH),
      y: coordinate(entry?.y, defaults.y, CARD_HEIGHT)
    }];
  }));
}

function displayText(text) {
  const chars = Array.from(text ?? "");
  return chars.length > 27 ? chars.slice(0, 26).join("") + "…" : chars.join("");
}

export function cardFace(card) {
  const layout = cardDesign(card.design);
  const text = { name: displayText(card.name), type: displayText(card.type),
    level: `${t("Clearance")} ${String(card.level).padStart(2, "0")}` };
  return { ...card, labels: Object.entries(labels).map(([key, { label }]) => ({
    key, label: t(label), text: text[key], ...layout[key]
  })) };
}

function formCoordinate(input) {
  return input.value === "" ? undefined : Number(input.value);
}

export function readDesign(form) {
  return cardDesign(Object.fromEntries(Object.keys(labels).map(key => [key, {
    visible: form.elements[`${key}Visible`].checked,
    x: formCoordinate(form.elements[`${key}X`]),
    y: formCoordinate(form.elements[`${key}Y`])
  }])));
}

export function bindDesigner(form, validImagePath) {
  const face = form.querySelector("[data-card-face]");
  const artwork = face.querySelector("[data-face-artwork]");
  const update = () => {
    const image = form.elements.image.value.trim();
    const source = image && validImagePath(image) ? image : null;
    if (source !== artwork.getAttribute("href")) {
      if (source) artwork.setAttribute("href", source);
      else artwork.removeAttribute("href");
      artwork.toggleAttribute("hidden", !source);
    }
    for (const [key, label] of Object.entries(readDesign(form))) {
      const text = face.querySelector(`[data-face-label="${key}"]`);
      text.toggleAttribute("hidden", !label.visible);
      text.setAttribute("x", label.x);
      text.setAttribute("y", label.y);
    }
  };
  form.addEventListener("input", update);
  artwork.addEventListener("error", () => { artwork.setAttribute("hidden", ""); });

  let drag;
  const localPoint = event => new DOMPoint(event.clientX, event.clientY).matrixTransform(face.getScreenCTM().inverse());
  face.addEventListener("pointerdown", event => {
    const label = event.target.closest("[data-face-label]");
    if (!label || event.button !== 0 || drag) return;
    event.preventDefault();
    const { x, y } = localPoint(event);
    drag = { id: event.pointerId, key: label.dataset.faceLabel,
      offsetX: x - Number(label.getAttribute("x")), offsetY: y - Number(label.getAttribute("y")) };
    face.setPointerCapture(event.pointerId);
  });
  face.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const { x, y } = localPoint(event);
    form.elements[`${drag.key}X`].value = coordinate(x - drag.offsetX, 0, CARD_WIDTH);
    form.elements[`${drag.key}Y`].value = coordinate(y - drag.offsetY, 0, CARD_HEIGHT);
    update();
  });
  face.addEventListener("lostpointercapture", () => { drag = undefined; });
}
