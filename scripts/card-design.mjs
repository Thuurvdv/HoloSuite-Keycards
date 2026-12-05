import { currentAssetPath, PATH, t, validImagePath } from "./constants.mjs";

export const CARD_WIDTH = 320;
export const CARD_HEIGHT = 196;
export const CARD_TEXT_LIMIT = 48;
const DEFAULT_ARTWORK = `${PATH}/assets/card-background.svg`;
const ARTWORK_FRAME = { x: 0, y: 0, width: CARD_WIDTH, height: CARD_HEIGHT };
const PROFILE_FRAME = { x: 18, y: 48, width: 64, height: 64 };
const MIN_IMAGE_SIZE = 12;
const MIN_LABEL_SIZE = 6;
const MAX_LABEL_SIZE = 72;
const MIN_LABEL_WIDTH = 6;
const resizeEdges = {
  left: { axis: "x", dimension: "width", limit: CARD_WIDTH, leading: true },
  right: { axis: "x", dimension: "width", limit: CARD_WIDTH, leading: false },
  top: { axis: "y", dimension: "height", limit: CARD_HEIGHT, leading: true },
  bottom: { axis: "y", dimension: "height", limit: CARD_HEIGHT, leading: false }
};
export const CARD_FONTS = {
  "keania-one": "FontKeaniaOne",
  foundry: "FontFoundry",
  "source-sans-3": "FontSourceSans3",
  "barlow-condensed": "FontBarlowCondensed",
  "ibm-plex-mono": "FontIBMPlexMono"
};
const anchors = { start: "AlignLeft", middle: "AlignCenter", end: "AlignRight" };

const labels = {
  name: { label: "Name", x: CARD_WIDTH / 2, y: 20, size: 19 },
  type: { label: "TypeLabel", x: 94, y: 67, size: 15 },
  level: { label: "Clearance", x: 225, y: 159, size: 15 },
  custom: { label: "CardText", x: CARD_WIDTH / 2, y: 175, size: 15 }
};

const bounded = (value, fallback, min, max) =>
  Math.round(Math.max(min, Math.min(max, Number.isFinite(value) ? value : fallback)));

function imageFrame(value, defaults) {
  const width = bounded(value?.width, defaults.width, MIN_IMAGE_SIZE, CARD_WIDTH);
  const height = bounded(value?.height, defaults.height, MIN_IMAGE_SIZE, CARD_HEIGHT);
  const contain = value?.contain === true || width !== defaults.width || height !== defaults.height;
  return {
    x: bounded(value?.x, defaults.x, 0, CARD_WIDTH - width),
    y: bounded(value?.y, defaults.y, 0, CARD_HEIGHT - height), width, height,
    ...(contain ? { contain: true } : {})
  };
}

export function cardDesign(value, { stored = false } = {}) {
  const design = Object.fromEntries(Object.entries(labels).map(([key, defaults]) => {
    const entry = value?.[key];
    return [key, {
      visible: entry?.visible !== false,
      x: bounded(entry?.x, defaults.x, 0, CARD_WIDTH),
      y: bounded(entry?.y, defaults.y, 0, CARD_HEIGHT),
      size: bounded(entry?.size, defaults.size, MIN_LABEL_SIZE, MAX_LABEL_SIZE),
      ...(Number.isFinite(entry?.width) ? { width: bounded(entry.width, CARD_WIDTH, MIN_LABEL_WIDTH, CARD_WIDTH) } : {}),
      anchor: Object.hasOwn(anchors, entry?.anchor) ? entry.anchor : "middle"
    }];
  }));
  // Older saves recorded the original default even when the name was never moved.
  if (stored && value?.version === undefined && value?.name?.x === 94 && value.name.y === labels.name.y) {
    design.name.x = labels.name.x;
  }
  const font = Object.hasOwn(CARD_FONTS, value?.font) ? value.font : "keania-one";
  const source = typeof value?.profile?.image === "string" ? value.profile.image.trim().slice(0, 1024) : "";
  const profile = {
    image: validImagePath(source) ? currentAssetPath(source) : "",
    ...imageFrame(value?.profile, PROFILE_FRAME)
  };
  design.custom.text = typeof value?.custom?.text === "string"
    ? value.custom.text.replace(/[\r\n]+/g, " ").trim().slice(0, CARD_TEXT_LIMIT) : "";
  return { ...design, font, artwork: imageFrame(value?.artwork, ARTWORK_FRAME), profile, version: 1 };
}

export function layoutPreset(design) {
  const layout = cardDesign(design);
  const { image, ...profile } = layout.profile;
  const { text, ...custom } = layout.custom;
  return { ...layout, profile, custom };
}

function displayText(text) {
  const chars = Array.from(text ?? "");
  return chars.length > 27 ? chars.slice(0, 26).join("") + "…" : chars.join("");
}

const autoFit = (key, label) => !label.width && (key === "name" || key === "custom");

export function cardFace(card) {
  const layout = cardDesign(card.design, { stored: true });
  const text = { name: displayText(card.name), type: displayText(card.type),
    level: `${t("Clearance")} ${String(card.level).padStart(2, "0")}`, custom: layout.custom.text };
  return {
    ...card, font: layout.font, customText: layout.custom.text,
    artwork: { ...layout.artwork, image: card.image || DEFAULT_ARTWORK },
    profile: { ...layout.profile, maxX: CARD_WIDTH - layout.profile.width, maxY: CARD_HEIGHT - layout.profile.height },
    labels: Object.entries(labels).map(([key, { label }]) => ({
      ...layout[key], key, label: t(label), text: text[key],
      shown: layout[key].visible && (key !== "custom" || Boolean(text[key])),
      fit: autoFit(key, layout[key]),
      anchors: Object.entries(anchors).map(([id, name]) => ({ id, label: t(name), selected: id === layout[key].anchor }))
    }))
  };
}

function fitText(face) {
  for (const text of face.querySelectorAll('[data-face-fit]:not([hidden])')) {
    fitLabel(text);
  }
}

function fitLabel(text) {
  const maxWidth = CARD_WIDTH - 24;
  text.removeAttribute("textLength");
  if (text.getComputedTextLength() > maxWidth) text.setAttribute("textLength", maxWidth);
}

function reanchorLabel(text, anchor, xInput) {
  if (!text.textContent || text.getAttribute("text-anchor") === anchor) return;
  const hidden = text.hasAttribute("hidden");
  if (hidden) {
    text.removeAttribute("hidden");
    if (text.hasAttribute("data-face-fit")) fitLabel(text);
  }
  const left = text.getBBox().x;
  const x = Number(text.getAttribute("x"));
  text.setAttribute("text-anchor", anchor);
  xInput.value = bounded(x + left - text.getBBox().x, x, 0, CARD_WIDTH);
  text.toggleAttribute("hidden", hidden);
}

export function fitCardText(face, afterFit) {
  fitText(face);
  afterFit?.();
  const fonts = face.ownerDocument.fonts;
  if (fonts?.status !== "loading") return;
  const fit = () => {
    if (!face.isConnected) return;
    fitText(face);
    afterFit?.();
  };
  void fonts.ready.then(fit);
}

function formNumber(input) {
  return input.value === "" ? undefined : Number(input.value);
}

const frameFields = ["x", "y", "width", "height"];
const frameInput = (elements, key, field) => elements[`${key}${field[0].toUpperCase()}${field.slice(1)}`];

function readFrame(elements, key) {
  return {
    ...Object.fromEntries(frameFields.map(field => [field, formNumber(frameInput(elements, key, field))])),
    contain: elements[`${key}Contain`].value === "true"
  };
}

export function readDesign(form) {
  const positions = Object.fromEntries(Object.keys(labels).map(key => [key, {
    visible: form.elements[`${key}Visible`].checked,
    x: formNumber(form.elements[`${key}X`]),
    y: formNumber(form.elements[`${key}Y`]),
    size: formNumber(form.elements[`${key}Size`]),
    width: formNumber(form.elements[`${key}Width`]),
    anchor: form.elements[`${key}Anchor`].value
  }]));
  positions.custom.text = form.elements.customText.value;
  const profile = { image: form.elements.profileImage.value, ...readFrame(form.elements, "profile") };
  return cardDesign({ ...positions, font: form.elements.cardFont.value, profile, artwork: readFrame(form.elements, "artwork") });
}

export function applyLayoutPreset(form, preset) {
  const layout = layoutPreset(preset);
  form.elements.cardFont.value = layout.font;
  for (const key of ["profile", "artwork"]) {
    for (const field of frameFields) frameInput(form.elements, key, field).value = layout[key][field];
    form.elements[`${key}Contain`].value = layout[key].contain ? "true" : "";
  }
  for (const key of Object.keys(labels)) {
    const label = layout[key];
    form.elements[`${key}Visible`].checked = label.visible;
    form.elements[`${key}X`].value = label.x;
    form.elements[`${key}Y`].value = label.y;
    form.elements[`${key}Size`].value = label.size;
    form.elements[`${key}Width`].value = label.width ?? "";
    form.elements[`${key}Anchor`].value = label.anchor;
  }
  form.dispatchEvent(new Event("input", { bubbles: true }));
}

function updateImage(image, path) {
  const source = path || null;
  if (source === image.getAttribute("href")) return;
  if (source) image.setAttribute("href", source);
  else image.removeAttribute("href");
  image.toggleAttribute("hidden", !source);
}

function edgeSize(bounds, edge, delta, min, max) {
  const { axis, dimension, leading, limit } = edge;
  const size = bounds[dimension];
  const space = leading ? bounds[axis] + size : limit - bounds[axis];
  return bounded(size + (leading ? -delta : delta), size, min, Math.max(min, Math.min(max, Math.floor(space))));
}

function resizeLabel(elements, key, initial, bounds, edge, delta) {
  const { axis, dimension, leading, limit } = edge;
  const size = bounds[dimension];
  if (!size) return;
  const horizontal = axis === "x";
  const widthInput = frameInput(elements, key, "width");
  const sizeInput = elements[`${key}Size`];
  const positionInput = frameInput(elements, key, axis);
  if (!delta) {
    widthInput.value = initial.width ?? "";
    sizeInput.value = initial.size;
    positionInput.value = initial[axis];
    return;
  }
  const min = horizontal ? MIN_LABEL_WIDTH : Math.ceil(size * MIN_LABEL_SIZE / initial.size);
  const max = horizontal ? CARD_WIDTH : Math.floor(size * MAX_LABEL_SIZE / initial.size);
  const length = edgeSize(bounds, edge, delta, min, max);
  const fontSize = bounded(initial.size * length / size, initial.size, MIN_LABEL_SIZE, MAX_LABEL_SIZE);
  const scale = horizontal ? length / size : fontSize / initial.size;
  const position = bounds[axis] + (leading ? size * (1 - scale) : 0);
  positionInput.value = bounded(position + (initial[axis] - bounds[axis]) * scale, initial[axis], 0, limit);
  if (horizontal) widthInput.value = length;
  else {
    sizeInput.value = fontSize;
    widthInput.value = initial.width ?? (fontSize === initial.size ? ""
      : bounded(bounds.width, CARD_WIDTH, MIN_LABEL_WIDTH, CARD_WIDTH));
  }
}

export function bindDesigner(form) {
  const face = form.querySelector("[data-card-face]");
  const artwork = face.querySelector("[data-face-artwork]");
  const profile = face.querySelector("[data-face-profile]");
  const profilePosition = form.querySelector("[data-profile-position]");
  const { profileX, profileY } = form.elements;
  const selection = face.querySelector("[data-design-selection]");
  const outline = selection.querySelector("[data-design-outline]");
  const handles = selection.querySelectorAll("[data-design-resize]");
  const targets = { artwork, profile, ...Object.fromEntries(
    [...face.querySelectorAll("[data-face-label]")].map(text => [text.dataset.faceLabel, text])) };
  let selected;

  const drawSelection = () => {
    const target = targets[selected];
    const visible = target && !target.hasAttribute("hidden");
    selection.toggleAttribute("hidden", !visible);
    if (!visible) return;
    const { x, y, width, height } = target.getBBox();
    for (const [key, value] of Object.entries({ x, y, width, height })) outline.setAttribute(key, value);
    for (const handle of handles) {
      const { axis, leading } = resizeEdges[handle.dataset.designResize];
      const handleX = x + width * (axis === "x" ? Number(!leading) : 0.5);
      const handleY = y + height * (axis === "y" ? Number(!leading) : 0.5);
      handle.setAttribute("cx", bounded(handleX, 5, 5, CARD_WIDTH - 5));
      handle.setAttribute("cy", bounded(handleY, 5, 5, CARD_HEIGHT - 5));
    }
  };

  const update = () => {
    const image = form.elements.image.value.trim();
    const customArtwork = image && validImagePath(image);
    updateImage(artwork, customArtwork ? image : DEFAULT_ARTWORK);
    face.toggleAttribute("data-custom-artwork", Boolean(customArtwork));
    const layout = readDesign(form);
    updateImage(profile, layout.profile.image);
    for (const key of ["artwork", "profile"]) {
      for (const field of frameFields) targets[key].setAttribute(field, layout[key][field]);
      targets[key].setAttribute("preserveAspectRatio", layout[key].contain ? "xMidYMid meet" : "xMidYMid slice");
    }
    const hasProfile = Boolean(layout.profile.image);
    profilePosition.hidden = !hasProfile;
    profileX.disabled = !hasProfile;
    profileY.disabled = !hasProfile;
    profileX.max = CARD_WIDTH - layout.profile.width;
    profileY.max = CARD_HEIGHT - layout.profile.height;
    face.dataset.cardFont = layout.font;
    for (const key of Object.keys(labels)) {
      const label = layout[key];
      const text = targets[key];
      if (key === "custom") text.textContent = label.text;
      text.toggleAttribute("hidden", !label.visible || (key === "custom" && !label.text));
      text.setAttribute("x", label.x);
      text.setAttribute("y", label.y);
      text.setAttribute("text-anchor", label.anchor);
      text.style.setProperty("--hsc-label-size", `${label.size}px`);
      text.toggleAttribute("data-face-fit", autoFit(key, label));
      if (label.width) text.setAttribute("textLength", label.width);
      else text.removeAttribute("textLength");
    }
  };
  form.addEventListener("input", event => {
    if (event.target.closest("[data-layout-controls]")) return;
    const key = event.target.dataset.labelAnchor;
    if (key) reanchorLabel(targets[key], event.target.value, frameInput(form.elements, key, "x"));
    update();
    fitCardText(face, drawSelection);
  });
  for (const image of [artwork, profile]) image.addEventListener("error", drawSelection);

  let drag;
  const localPoint = event => new DOMPoint(event.clientX, event.clientY).matrixTransform(face.getScreenCTM().inverse());
  face.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag) return;
    const edge = resizeEdges[event.target.dataset.designResize];
    if (!edge) selected = Object.keys(targets).find(key => targets[key] === event.target);
    drawSelection();
    if (!selected) return;
    event.preventDefault();
    drag = { id: event.pointerId, start: localPoint(event), initial: readDesign(form)[selected],
      bounds: targets[selected].getBBox(), edge };
    face.setPointerCapture(event.pointerId);
  });
  face.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const { x, y } = localPoint(event);
    const dx = x - drag.start.x;
    const dy = y - drag.start.y;
    const { initial, bounds, edge } = drag;
    const elements = form.elements;
    const isLabel = Object.hasOwn(labels, selected);
    if (!edge) {
      const maxX = isLabel ? CARD_WIDTH : CARD_WIDTH - initial.width;
      const maxY = isLabel ? CARD_HEIGHT : CARD_HEIGHT - initial.height;
      elements[`${selected}X`].value = bounded(initial.x + dx, 0, 0, maxX);
      elements[`${selected}Y`].value = bounded(initial.y + dy, 0, 0, maxY);
    } else if (isLabel) {
      resizeLabel(elements, selected, initial, bounds, edge, edge.axis === "x" ? dx : dy);
    } else {
      const { axis, dimension, limit, leading } = edge;
      const length = edgeSize(initial, edge, axis === "x" ? dx : dy, MIN_IMAGE_SIZE, limit);
      frameInput(elements, selected, dimension).value = length;
      frameInput(elements, selected, axis).value = leading ? initial[axis] + initial[dimension] - length : initial[axis];
      elements[`${selected}Contain`].value = initial.contain || length !== initial[dimension] ? "true" : "";
    }
    update();
    fitText(face);
    drawSelection();
  });
  face.addEventListener("lostpointercapture", () => { drag = undefined; });
}
