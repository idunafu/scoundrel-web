import { CARDS, Game, ROOM_SIZE, SKIP_ROOM } from "./game.mjs?v=2";
import { decodeReplay } from "./replay.mjs";

const form = document.querySelector("#replay-form");
const input = document.querySelector("#replay-input");
const submit = form.querySelector("button");
const status = document.querySelector("#replay-status");
const details = document.querySelector("#replay-details");
const deal = document.querySelector("#replay-deal");
const count = document.querySelector("#replay-count");
const note = document.querySelector("#replay-note");
const list = document.querySelector("#replay-steps");
let dataset;

async function loadDataset() {
  if (!dataset) {
    const response = await fetch("./puzzles.json");
    if (!response.ok) throw new Error("Could not load decks");
    const data = await response.json();
    if (data?.schema_version !== 1 || !Array.isArray(data.puzzles)) {
      throw new Error("Invalid deck data");
    }
    dataset = data;
  }
  return dataset;
}

function describeActions(deck, actions) {
  const game = new Game(deck);
  return actions.map((action, index) => {
    const state = game.observe();
    if (!state.legalActions.includes(action)) {
      throw new Error(`第 ${index + 1} 手は、この配札では実行できません。`);
    }
    game.step(action);

    if (action === SKIP_ROOM) return "部屋を回避";
    const card = CARDS[state.room[action % ROOM_SIZE]];
    const label = card.label + card.suit;
    if (action >= ROOM_SIZE) return `${label} を武器で攻撃`;
    if (card.kind === "monster") return `${label} を素手で攻撃`;
    if (card.kind === "weapon") return `${label} を装備`;
    return state.potionUsed ? `${label} を消費` : `${label} を飲む`;
  });
}

async function replayDetails({ seed, dealId, actions }) {
  let data;
  try {
    data = await loadDataset();
  } catch {
    return { warning: "配札データを読み込めなかったため、操作IDを表示しています。" };
  }
  const puzzle = data.seed === seed && data.puzzles.find((entry) => entry?.id === dealId);
  if (!puzzle) {
    return { warning: "この配札のカード情報が見つからないため、操作IDを表示しています。" };
  }
  try {
    return { steps: describeActions(puzzle.deck, actions) };
  } catch (error) {
    return { warning: `${error.message} 操作IDを表示しています。` };
  }
}

input.addEventListener("input", () => {
  input.removeAttribute("aria-invalid");
  status.textContent = "";
  details.hidden = true;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  details.hidden = true;
  const code = input.value;
  let replay;
  try {
    replay = decodeReplay(code);
  } catch {
    input.setAttribute("aria-invalid", "true");
    status.textContent = "リプレイコードを読み取れません。SC1. で始まるコードを確認してください。";
    input.focus();
    return;
  }

  submit.disabled = true;
  status.textContent = "リプレイを読み込み中…";
  const { steps, warning } = await replayDetails(replay);
  submit.disabled = false;
  if (input.value !== code) return;
  status.textContent = "";

  deal.textContent = `配札 #${replay.dealId}`;
  count.textContent = `${replay.actions.length} 手`;
  note.textContent = warning ?? "";
  note.hidden = !warning;
  const items = (steps ?? replay.actions.map((action) => `操作ID ${action}`)).map((step) => {
    const item = document.createElement("li");
    item.textContent = step;
    return item;
  });
  list.replaceChildren(...items);
  details.hidden = false;
  deal.focus();
});

submit.disabled = false;
