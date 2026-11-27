import { CARDS, Game, MAX_HEALTH, MAX_MONSTER_RANK, ROOM_SIZE, SKIP_ROOM } from "./game.mjs";

const kindLabels = { monster: "敵", weapon: "武器", potion: "回復薬" };
const gameView = document.querySelector("#game");
const picker = document.querySelector("#deal");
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

let decks;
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

function render(state) {
  slots.forEach((slot, index) => renderSlot(slot, index, state));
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

function startDeal() {
  game = new Game(decks.get(picker.value));
  playedActions = [];
  replayCode.value = "";
  copyStatus.textContent = "";
  render(game.observe());
  status.announcement.textContent = `配札 #${picker.value} を開始。ライフ ${MAX_HEALTH}。`;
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
      const payload = JSON.stringify({ seed: deckSeed, dealId: Number(picker.value), actions: playedActions });
      const encoded = btoa(payload).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
      replayCode.value = `SC1.${encoded}`;
    }
    result.focus();
    return;
  }
  status.announcement.textContent = `ライフ ${state.health}。この部屋であと ${state.picksRemaining} 枚。`;
  if (moveFocus && (button.disabled || button.hidden)) {
    room.querySelector("button:not([hidden]):not(:disabled)")?.focus();
  }
});

function selectDeal() {
  const url = new URL(location.href);
  url.searchParams.set("deal", picker.value);
  history.replaceState(null, "", url);
  startDeal();
}

picker.addEventListener("change", selectDeal);
randomDeal.addEventListener("click", () => {
  const selected = picker.selectedIndex;
  const index = Math.floor(Math.random() * (picker.options.length - 1));
  picker.selectedIndex = index >= selected ? index + 1 : index;
  selectDeal();
});
document.querySelector("#restart").addEventListener("click", startDeal);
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
    decks = new Map(data.puzzles.map(({ id, deck }) => [String(id), deck]));
    if (data.schema_version !== 1 || decks.size === 0 || decks.size !== data.puzzles.length) {
      throw new Error("Invalid deal data");
    }
    deckSeed = data.seed;
    const options = [...decks.keys()].map((id) => new Option(`#${id}`, id));
    picker.replaceChildren(...options);
    randomDeal.disabled = options.length < 2;
    const requestedDeal = new URLSearchParams(location.search).get("deal");
    if (decks.has(requestedDeal)) {
      picker.value = requestedDeal;
    } else {
      picker.selectedIndex = Math.floor(Math.random() * options.length);
    }
    startDeal();
    gameView.hidden = false;
    loading.hidden = true;
  } catch (error) {
    loading.textContent = "配札を読み込めませんでした。ページを再読み込みしてください。";
    console.error(error);
  }
}

loadDeals();
