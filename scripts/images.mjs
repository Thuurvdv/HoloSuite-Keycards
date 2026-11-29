import { currentAssetPath, DATA_SCOPE, dataFlag, owns, t } from "./constants.mjs";
import { cards, validImagePath } from "./store.mjs";

const IMAGE_OVERRIDES = "personalCardImages";
const extensions = ["webp", "png", "jpg", "jpeg", "gif"];
export const imageAccept = extensions.map(extension => `.${extension}`).join(",");
export const filePicker = () => foundry.applications.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
export const canUploadImage = () => game.user.can("FILES_UPLOAD");

export function cardImage(card) {
  const overrides = game.user.isGM ? null : dataFlag(game.user, IMAGE_OVERRIDES);
  const image = overrides?.[card.id];
  return typeof image === "string" && image && validImagePath(image) ? currentAssetPath(image) : card.imagePath;
}

export async function uploadCardImage(file) {
  if (!canUploadImage()) throw new Error(t("UploadPermission"));
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (!file.size || !extensions.includes(extension)) throw new Error(t("InvalidUploadImage"));
  const upload = new File([file], `holoaccess-${foundry.utils.randomID()}.${extension}`, { type: file.type });
  const result = await filePicker().upload("data", `worlds/${game.world.id}`, upload, {}, { notify: false });
  if (!result?.path) throw new Error(t("UploadImageFailed"));
  return result.path;
}

export async function uploadPersonalCardImage(id, file) {
  const canCustomize = () => !game.user.isGM && cards().some(card =>
    card.id === id && card.actorIds.some(actorId => owns(game.actors.get(actorId), game.user)));
  if (!canCustomize()) throw new Error(t("Unavailable"));
  const path = await uploadCardImage(file);
  if (!canCustomize()) throw new Error(t("Unavailable"));
  await game.user.update({ flags: { [DATA_SCOPE]: { [IMAGE_OVERRIDES]: { [id]: path } } } });
}
