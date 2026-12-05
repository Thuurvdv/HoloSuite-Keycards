import { gmAuthority, ID, REQUEST, RESPONSE, validLevel } from "./constants.mjs";
import { authorize, checkActorKeycard } from "./authorization.mjs";

const pending = new Map();
const recent = new Map();
const queues = new Map();
const timeout = 8000;
const lifetime = 20000;
const messageLimit = 512;
const credentialScanLimit = 4096;
const validId = id => typeof id === "string" && /^[a-zA-Z0-9]{16}$/.test(id);
const responseCodes = new Set(["Granted", "Closed", "DoorUnavailable", "CannotInteract", "NoGM",
  "NoToken", "Unassigned", "WrongType", "LowClearance", "RequestFailed", "TerminalUnavailable", "TerminalDenied"]);

function parse(value, limit = messageLimit) {
  if (typeof value !== "string" || value.length > limit) return null;
  try { return JSON.parse(value); } catch { return null; }
}

export function validScanRequirements(requirements) {
  const ids = requirements?.acceptedTypeIds;
  return validLevel(requirements?.minimumClearance) && Array.isArray(ids) && ids.length > 0
    && [...ids].every(id => typeof id === "string" && id.length > 0);
}

export function authenticatedRequest(user, changes, senderId, now = Date.now()) {
  if (senderId !== user.id || !user.active) return null;
  const value = changes.flags?.[ID]?.[REQUEST];
  const request = parse(value, credentialScanLimit);
  if (!request || !validId(request.id) || !Number.isSafeInteger(request.sent)
    || Math.abs(now - request.sent) > lifetime) return null;
  if (request.action === "credential-scan") {
    return validId(request.actorId) && validId(request.cardId) && validScanRequirements(request.requirements)
      ? request : null;
  }
  if (value.length > messageLimit) return null;
  if (request.action === "terminal-scan") {
    const { terminalId, actorId, cardId } = request;
    return typeof terminalId === "string" && terminalId.length > 0 && terminalId.length <= 128
      && validId(actorId) && validId(cardId) ? request : null;
  }
  if (request.action === "terminal-action") {
    const { terminalId, kind, targetId, actorId, cardId } = request;
    return [terminalId, targetId].every(value => typeof value === "string" && value.length > 0 && value.length <= 128)
      && ["camera", "utility"].includes(kind) && validId(actorId) && validId(cardId) ? request : null;
  }
  return [request.sceneId, request.wallId, request.tokenId].every(validId)
    && (request.action === "close" || (request.action === "scan" && validId(request.cardId))) ? request : null;
}

export function serializeWall(sceneId, wallId, operation) {
  const key = `${sceneId}.${wallId}`;
  const result = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(operation);
  queues.set(key, result);
  const clean = () => { if (queues.get(key) === result) queues.delete(key); };
  result.then(clean, clean);
  return result;
}

export function startTransport() {
  Hooks.on("updateUser", (user, changes, _options, senderId) => {
    if (user.id === game.user.id) {
      const response = parse(changes.flags?.[ID]?.[RESPONSE]);
      const waiting = pending.get(response?.id);
      if (waiting && waiting.gm === senderId && game.users.get(senderId)?.isGM && responseCodes.has(response.code)) {
        waiting.finish(response.code);
      }
    }
    if (!game.user.isGM || gmAuthority()?.id !== game.user.id) return;
    const request = authenticatedRequest(user, changes, senderId);
    if (!request) return;
    const now = Date.now();
    for (const [key, expires] of recent) if (expires <= now) recent.delete(key);
    const key = `${user.id}.${request.id}`;
    if (recent.has(key)) return;
    recent.set(key, now + 2 * lifetime);
    const run = async () => {
      if (gmAuthority()?.id !== game.user.id || Date.now() - request.sent > lifetime) return;
      let code;
      try { code = await authorizeRequest(request, user); }
      catch (error) { console.error(ID, error); code = "RequestFailed"; }
      if (user.active) await user.setFlag(ID, RESPONSE, JSON.stringify({ id: request.id, code }));
    };
    const result = request.action === "scan" || request.action === "close"
      ? serializeWall(request.sceneId, request.wallId, run) : run();
    void result.catch(error => console.error(ID, error));
  });
}

function authorizeRequest(request, user) {
  if (request.action === "credential-scan") {
    return checkActorKeycard(user, request.actorId, request.cardId, request.requirements);
  }
  if (request.action === "terminal-scan") return authorizeTerminal(request, user);
  if (request.action === "terminal-action") {
    const terminal = game.modules.get("holosuite-terminal");
    return terminal?.active && terminal.api?.authorizeKeycardAction?.(request.terminalId, request.kind, request.targetId,
      user, request.actorId, request.cardId) || "TerminalUnavailable";
  }
  return authorize(request, user);
}

function authorizeTerminal(request, user) {
  const terminal = game.modules.get("holosuite-terminal");
  return terminal?.active && terminal.api?.authorizeKeycardLogin?.(request.terminalId, user, request.actorId, request.cardId)
    || "TerminalUnavailable";
}

export function requestDoor(action, wall, tokenId, cardId) {
  return sendRequest({ action, sceneId: wall.parent.id, wallId: wall.id, tokenId, cardId });
}

export function requestTerminalScan(terminalId, actorId, cardId) {
  return sendRequest({ action: "terminal-scan", terminalId, actorId, cardId });
}

export function requestTerminalAction(terminalId, kind, targetId, actorId, cardId) {
  return sendRequest({ action: "terminal-action", terminalId, kind, targetId, actorId, cardId });
}

export function requestCredentialScan(actorId, cardId, requirements) {
  return sendRequest({ action: "credential-scan", actorId, cardId, requirements });
}

function sendRequest(fields) {
  const gm = gmAuthority();
  if (!gm) return Promise.resolve("NoGM");
  const id = foundry.utils.randomID();
  const request = JSON.stringify({ ...fields, id, sent: Date.now() });
  const limit = fields.action === "credential-scan" ? credentialScanLimit : messageLimit;
  if (request.length > limit) return Promise.resolve("RequestFailed");
  return new Promise(resolve => {
    const finish = code => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(code);
    };
    const timer = setTimeout(() => finish("Timeout"), timeout);
    pending.set(id, { gm: gm.id, finish });
    game.user.setFlag(ID, REQUEST, request).catch(error => {
      console.error(ID, error);
      finish("RequestFailed");
    });
  });
}
