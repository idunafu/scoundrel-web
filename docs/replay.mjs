import { SKIP_ROOM } from "./game.mjs?v=2";

const prefix = "SC1.";

export function encodeReplay({ seed, dealId, actions }) {
  const payload = JSON.stringify({ seed, dealId, actions });
  const encoded = btoa(payload).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return prefix + encoded;
}

export function decodeReplay(code) {
  const compact = code.replace(/\s+/g, "");
  const encoded = compact.slice(prefix.length);
  if (!compact.startsWith(prefix) || encoded.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw new SyntaxError("Invalid replay code");
  }

  const payload = JSON.parse(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")));
  const { seed, dealId, actions } = payload ?? {};
  if (
    !Number.isSafeInteger(seed) ||
    !Number.isSafeInteger(dealId) || dealId < 0 ||
    !Array.isArray(actions) || actions.length === 0 ||
    !actions.every((action) => Number.isInteger(action) && action >= 0 && action <= SKIP_ROOM)
  ) {
    throw new SyntaxError("Invalid replay data");
  }
  return { seed, dealId, actions };
}
