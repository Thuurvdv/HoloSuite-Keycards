import { gmAuthority, ID, REQUEST, RESPONSE } from "./constants.mjs";
import { authorize } from "./authorization.mjs";

const pending = new Map();
const recent = new Map();
const queues = new Map();
const timeout = 8000;
const lifetime = 20000;
const validId = id => typeof id === "string" && /^[a-zA-Z0-9]{16}$/.test(id);
const responseCodes = new Set(["Granted", "Closed", "DoorUnavailable", "CannotInteract", "NoGM",
  "NoToken", "Unassigned", "WrongType", "LowClearance", "RequestFailed", "TerminalUnavailable", "TerminalDenied"]);

function parse(value) {
  if (typeof value !== "string" || value.length > 512) return null;
  try { return JSON.parse(value); } catch { return null; }
}

export function authenticatedRequest(user, changes, senderId, now = Date.now()) {
  if (senderId !== user.id || !user.active) return null;
  const request = parse(changes.flags?.[ID]?.[REQUEST]);
  if (!request || !validId(request.id) || !Number.isSafeInteger(request.sent)
    || Math.abs(now - request.sent) > lifetime) return null;
  if (request.action === "terminal-scan") {
    const { terminalId, actorId, cardId } = request;
    return typeof terminalId === "string" && terminalId.length > 0 && terminalId.length <= 128
      && validId(actorId) && validId(cardId) ? request : null;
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
      try {
        code = await (request.action === "terminal-scan" ? authorizeTerminal(request, user) : authorize(request, user));
      }
      catch (error) { console.error(ID, error); code = "RequestFailed"; }
      if (user.active) await user.setFlag(ID, RESPONSE, JSON.stringify({ id: request.id, code }));
    };
    const result = request.action === "terminal-scan" ? run() : serializeWall(request.sceneId, request.wallId, run);
    void result.catch(error => console.error(ID, error));
  });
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

function sendRequest(fields) {
  const gm = gmAuthority();
  if (!gm) return Promise.resolve("NoGM");
  const id = foundry.utils.randomID();
  const request = { ...fields, id, sent: Date.now() };
  return new Promise(resolve => {
    const finish = code => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(code);
    };
    const timer = setTimeout(() => finish("Timeout"), timeout);
    pending.set(id, { gm: gm.id, finish });
    game.user.setFlag(ID, REQUEST, JSON.stringify(request)).catch(error => {
      console.error(ID, error);
      finish("RequestFailed");
    });
  });
}
