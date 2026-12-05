export const ID = "holosuite-keycards";
export const PATH = `modules/${ID}`;
// Keep the original storage keys so existing worlds need no data migration.
export const DATA_SCOPE = "holosuite-security-cards";
export const LOCK = "holoLock";
export const CARD = "credential";
export const TYPES = "accessTypes";
export const REGISTRY = "credentialRegistry";
export const REQUEST = "scanRequest";
export const RESPONSE = "scanResponse";
export const key = name => `HOLOSECURITY.${name}`;
export const t = (name, data) => data ? game.i18n.format(key(name), data) : game.i18n.localize(key(name));
export const gmAuthority = () => game.users.activeGM
  ?? game.users.filter(user => user.isGM && user.active).sort((a, b) => a.id.localeCompare(b.id))[0];
export const owns = (actor, user) => actor?.testUserPermission(user, "OWNER") === true;
export const isDoor = wall => wall?.door > CONST.WALL_DOOR_TYPES.NONE;
export const dataFlag = (document, name) => document?.flags?.[DATA_SCOPE]?.[name];
export const lockOf = wall => isDoor(wall) ? dataFlag(wall, LOCK) : undefined;
export const secured = wall => lockOf(wall)?.enabled === true && wall.ds === CONST.WALL_DOOR_STATES.LOCKED;
export const validLevel = value => Number.isInteger(value) && value >= 0 && value <= 10;
export const validImagePath = image => !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(image) || /^https?:\/\//i.test(image);
export const template = name => `${PATH}/templates/${name}.hbs`;
export const currentAssetPath = path => path.replace(new RegExp(`^(/?modules/)${DATA_SCOPE}/`), `$1${ID}/`);
export const render = (...args) => (foundry.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate)(...args);
