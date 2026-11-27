import { CARDS, Game, MAX_HEALTH, MAX_MONSTER_RANK, ROOM_SIZE, SKIP_ROOM } from "./game.mjs?v=2";
import { encodeReplay } from "./replay.mjs";

const kindLabels = { monster: "敵", weapon: "武器", potion: "回復薬" };
const gameView = document.querySelector("#game");
const randomDeal = document.querySelector("#random-deal");
const room = document.querySelector("#room");
const avoid = document.querySelector("#avoid");
const result = document.querySelector("#result");
const replay = document.querySelector("#replay");
const replayCode = document.querySelector("#replay-code");
const copyStatus = document.querySelector("#copy-status");
const status = {
  picks: document.querySelector("#picks"),
  health: document.querySelector("#health"),
  healthMeter: document.querySelector("#health-meter"),
  weapon: document.querySelector("#weapon"),
  weaponLimit: document.querySelector("#weapon-limit"),
  dungeon: document.querySelector("#dungeon"),
  potion: document.querySelector("#potion"),
  avoidHint: document.querySelector("#avoid-hint"),
  outcome: document.querySelector("#outcome"),
  score: document.querySelector("#score"),
  announcement: document.querySelector("#announcement"),
};
const pileViews = new Map(Array.from(document.querySelectorAll("[data-pile]"), (pile) => [
  pile.dataset.pile,
  { count: pile.querySelector(".pile-count"), cards: pile.querySelector(".pile-cards") },
]));

const slots = Array.from({ length: ROOM_SIZE }, (_, slot) => {
  const node = document.querySelector("#card-template").content.firstElementChild.cloneNode(true);
  const primary = node.querySelector(".primary-action");
  const weapon = node.querySelector(".weapon-action");
  primary.dataset.action = slot;
  weapon.dataset.action = slot + ROOM_SIZE;
  room.append(node);
  return {
    node,
    corners: node.querySelectorAll(".card-corner"),
    suit: node.querySelector(".card-suit"),
    kind: node.querySelector(".card-kind"),
    name: node.querySelector(".card-name"),
    primary,
    weapon,
  };
});

let puzzles;
let currentPuzzle;
let deckSeed;
let game;
let playedActions = [];

function renderSlot(slot, index, state) {
  const id = state.room[index];
  const card = CARDS[id];
  const name = card ? `${card.label}${card.suit}` : "";
  slot.node.dataset.kind = card?.kind ?? "empty";
  for (const corner of slot.corners) corner.textContent = name;
  slot.suit.textContent = card?.suit ?? "·";
  slot.kind.textContent = card ? kindLabels[card.kind] : "";
  slot.name.textContent = card ? `${name} ${kindLabels[card.kind]}` : "空きスロット";
  slot.primary.hidden = !card;
  slot.weapon.hidden = card?.kind !== "monster";
  if (!card) return;

  let label;
  if (card.kind === "monster") {
    label = `素手 −${card.rank}`;
    const weapon = CARDS[state.weapon];
    if (!weapon) {
      slot.weapon.textContent = "武器なし";
    } else if (card.rank > state.weaponLimit) {
      slot.weapon.textContent = "上限超過";
    } else {
      const damage = Math.max(0, card.rank - weapon.rank);
      slot.weapon.textContent = `武器 ${damage ? `−${damage}` : "0"}`;
    }
    slot.weapon.setAttribute("aria-label", `${name} ${slot.weapon.textContent}`);
    slot.weapon.disabled = !state.legalActions.includes(index + ROOM_SIZE);
  } else if (card.kind === "weapon") {
    label = "装備する";
  } else {
    const healing = Math.min(card.rank, MAX_HEALTH - state.health);
    label = state.potionUsed ? "消費する" : `飲む +${healing}`;
  }
  slot.primary.textContent = label;
  slot.primary.setAttribute("aria-label", `${name} ${label}`);
  slot.primary.disabled = !state.legalActions.includes(index);
}

function renderCardPiles({ discard, avoided, dungeon }) {
  const remaining = { monster: [], potion: [], weapon: [] };
  for (const id of dungeon.sort((first, second) => first - second)) {
    remaining[CARDS[id].kind].push(id);
  }

  for (const [pile, ids] of Object.entries({ discard, avoided, ...remaining })) {
    const view = pileViews.get(pile);
    view.count.textContent = `${ids.length} 枚`;
    const cards = ids.map((id) => {
      const { label, suit, kind } = CARDS[id];
      const item = document.createElement("li");
      item.dataset.kind = kind;
      item.textContent = label + suit;
      return item;
    });
    view.cards.replaceChildren(...cards);
  }
}

function render(state) {
  slots.forEach((slot, index) => renderSlot(slot, index, state));
  renderCardPiles(game.cardPiles());
  status.picks.textContent = state.done ? "探索終了" : `あと ${state.picksRemaining} 枚`;
  status.health.textContent = `${state.health} / ${MAX_HEALTH}`;
  status.healthMeter.value = state.health;
  status.healthMeter.textContent = status.health.textContent;

  const weapon = CARDS[state.weapon];
  status.weapon.textContent = weapon ? `${weapon.label}${weapon.suit}` : "なし";
  if (!weapon) {
    status.weaponLimit.textContent = "攻撃できる敵 —";
  } else if (state.weaponLimit === MAX_MONSTER_RANK) {
    status.weaponLimit.textContent = "攻撃できる敵 すべて（14以下）";
  } else {
    status.weaponLimit.textContent = `攻撃できる敵 ランク ${state.weaponLimit} 以下`;
  }
  status.dungeon.textContent = `${state.dungeonCount} 枚`;
  status.potion.textContent = state.potionUsed ? "使用済み" : "未使用";

  avoid.disabled = !state.legalActions.includes(SKIP_ROOM);
  if (state.done) {
    status.avoidHint.textContent = "";
  } else if (!avoid.disabled) {
    status.avoidHint.textContent = "4枚を山札の末尾に戻します。";
  } else {
    status.avoidHint.textContent = state.room.every(Boolean)
      ? "2部屋続けて回避はできません。"
      : "4枚そろった部屋の最初に回避できます。";
  }
  result.hidden = !state.done;
  replay.hidden = !state.won;
  if (state.done) {
    result.dataset.won = state.won;
    status.outcome.textContent = state.won ? "ダンジョン踏破" : "力尽きた";
    status.score.textContent = state.score;
  }
}

function pickRandomPuzzle(excludedPuzzle) {
  const candidates = puzzles.filter((puzzle) => puzzle !== excludedPuzzle);
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function startDeal(puzzle) {
  game = new Game(puzzle.deck);
  currentPuzzle = puzzle;
  const url = new URL(location.href);
  const dealId = String(puzzle.id);
  if (url.searchParams.get("deal") !== dealId) {
    url.searchParams.set("deal", dealId);
    history.replaceState(history.state, "", url);
  }
  playedActions = [];
  replayCode.value = "";
  copyStatus.textContent = "";
  render(game.observe());
  status.announcement.textContent = `ゲームを開始。ライフ ${MAX_HEALTH}。`;
}

gameView.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button || button.disabled) return;
  const action = Number(button.dataset.action);
  game.step(action);
  playedActions.push(action);
  const state = game.observe();
  const moveFocus = document.activeElement === button;
  render(state);
  if (state.done) {
    if (state.won) {
      replayCode.value = encodeReplay({ seed: deckSeed, dealId: currentPuzzle.id, actions: playedActions });
    }
    result.focus();
    return;
  }
  status.announcement.textContent = `ライフ ${state.health}。この部屋であと ${state.picksRemaining} 枚。`;
  if (moveFocus && (button.disabled || button.hidden)) {
    room.querySelector("button:not([hidden]):not(:disabled)")?.focus();
  }
});

randomDeal.addEventListener("click", () => {
  startDeal(pickRandomPuzzle(currentPuzzle));
});
document.querySelector("#restart").addEventListener("click", () => startDeal(currentPuzzle));
document.querySelector("#show-rules").addEventListener("click", () => {
  document.querySelector("#rules").showModal();
});
document.querySelector("#copy-replay").addEventListener("click", async () => {
  const actions = playedActions;
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(replayCode.value);
      if (actions === playedActions) copyStatus.textContent = "コピーしました。";
      return;
    } catch {
      // Clipboard access can be disabled by the browser.
    }
  }
  if (actions !== playedActions) return;
  replayCode.focus();
  replayCode.select();
  copyStatus.textContent = "選択したコードをコピーしてください。";
});

async function loadDeals() {
  const loading = document.querySelector("#loading");
  try {
    const response = await fetch("./puzzles.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const ids = new Set(data.puzzles.map(({ id }) => id));
    if (data.schema_version !== 1 || ids.size === 0 || ids.size !== data.puzzles.length) {
      throw new Error("Invalid deal data");
    }
    puzzles = data.puzzles;
    deckSeed = data.seed;
    randomDeal.disabled = puzzles.length < 2;
    const requestedId = new URLSearchParams(location.search).get("deal");
    const requestedPuzzle = puzzles.find(({ id }) => String(id) === requestedId);
    startDeal(requestedPuzzle ?? pickRandomPuzzle());
    gameView.hidden = false;
    loading.hidden = true;
  } catch (error) {
    loading.textContent = "配札を読み込めませんでした。ページを再読み込みしてください。";
    console.error(error);
  }
}

loadDeals();
