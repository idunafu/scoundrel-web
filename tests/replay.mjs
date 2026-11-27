import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { CARDS, ROOM_SIZE, SKIP_ROOM } from "../docs/game.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const reference = fileURLToPath(new URL("./reference.py", import.meta.url));
const traces = JSON.parse(execFileSync("python3", ["-B", reference, ...process.argv.slice(2)], {
  encoding: "utf8",
  maxBuffer: 8 * 1024 * 1024,
}));

const prefix = "/scoundrel-web/";
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webp": "image/webp",
};
const assets = new Set([
  "index.html", "style.css", "app.mjs", "game.mjs", "puzzles.json", "dungeon.webp",
  "replay.html", "replay.mjs", "replay-page.mjs",
]);
const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  const file = (pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname.slice(1)) || "index.html";
  if (!assets.has(file)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(`../docs/${file}`, import.meta.url));
    response.writeHead(200, { "Content-Type": mimeTypes[extname(file)] }).end(body);
  } catch (error) {
    response.writeHead(500).end(error.message);
  }
});

async function openGame(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator("#game").waitFor();
}

async function checkPage(page, url) {
  const errors = [];
  const onPageError = (error) => errors.push(error.message);
  page.on("pageerror", onPageError);
  await openGame(page, url);
  page.off("pageerror", onPageError);
  assert.equal(await page.locator(".hero p").textContent(), "ひとり用のダンジョンカードゲーム。");
  assert.equal(await page.locator("select").count(), 0);
  assert.equal(await page.locator("#announcement").textContent(), "ゲームを開始。ライフ 20。");
  assert.match(new URL(page.url()).searchParams.get("deal") ?? "", /^\d+$/);
  assert.equal(await page.locator("#health").textContent(), "20 / 20");
  assert.equal(await page.locator("#dungeon").textContent(), "40 枚");
  assert.equal(await page.locator("#avoid").isEnabled(), true);
  assert.deepEqual(errors, []);
}

async function checkOpening(page, deal) {
  const expected = deal.deck.slice(0, ROOM_SIZE).map((id) => CARDS[id].label + CARDS[id].suit);
  assert.deepEqual(await page.locator(".slot .card-corner:first-child").allTextContents(), expected);
  assert.equal(new URL(page.url()).searchParams.get("deal"), String(deal.id));
}

server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { Math.random = () => 0.999999; });
  const [firstDeal, secondDeal] = traces.deals;
  const lastDeal = traces.deals.at(-1);
  await checkPage(page, `${base}/?deal=${secondDeal.id}&ref=test#game`);
  assert.equal(page.url(), `${base}/?deal=${secondDeal.id}&ref=test#game`);
  await checkOpening(page, secondDeal);
  await checkPage(page, base + prefix);
  await checkOpening(page, lastDeal);
  await checkPage(page, `${base}${prefix}?deal=unknown`);
  await checkOpening(page, lastDeal);
  await checkPage(page, `${base}${prefix}?deal=${firstDeal.id}`);
  await checkOpening(page, firstDeal);

  await page.getByRole("button", { name: "遊び方" }).click();
  assert.equal(await page.getByRole("dialog").isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").isVisible(), false);

  const firstRoom = await page.locator(".card-name").allTextContents();
  await page.locator("#avoid").click();
  assert.equal(await page.locator("#avoid").isEnabled(), false);
  assert.notDeepEqual(await page.locator(".card-name").allTextContents(), firstRoom);
  for (const action of [0, 1, 2]) await page.locator(`[data-action="${action}"]`).click();
  assert.equal(await page.locator("#outcome").textContent(), "力尽きた");
  assert.ok(Number(await page.locator("#score").textContent()) < 0);
  assert.equal(await page.locator("#replay").isVisible(), false);
  await page.getByRole("button", { name: "同じ配札でやり直す" }).click();
  assert.deepEqual(await page.locator(".card-name").allTextContents(), firstRoom);
  assert.equal(page.url(), `${base}${prefix}?deal=${firstDeal.id}`);
  assert.equal(await page.locator("#result").isVisible(), false);
  await page.locator("#avoid").click();
  await page.getByRole("button", { name: "ランダム配札" }).click();
  await checkOpening(page, lastDeal);
  assert.equal(await page.locator("#dungeon").textContent(), "40 枚");
  assert.equal(await page.locator("#avoid").isEnabled(), true);
  const shared = await browser.newPage();
  try {
    await checkPage(shared, page.url());
    await checkOpening(shared, lastDeal);
  } finally {
    await shared.close();
  }
  await page.getByRole("button", { name: "ランダム配札" }).click();
  await checkOpening(page, traces.deals.at(-2));

  const publicData = await page.evaluate(async () => (await fetch("./puzzles.json")).json());
  assert.deepEqual(publicData.puzzles, traces.deals.map(({ id, deck }) => ({ id, deck })));
  const scores = [];
  let moves = 0;
  for (const trace of traces.deals) {
    await openGame(page, `${base}${prefix}?deal=${trace.id}`);
    scores.push(await verifyReplay(page, trace, publicData.seed, true));
    moves += trace.actions.length;
  }
  for (const trace of traces.edges) await verifyReplay(page, trace, publicData.seed, false);

  const summary = { wins: scores.length, moves, min: Math.min(...scores), max: Math.max(...scores) };
  assert.deepEqual(summary, { wins: 116, moves: 6053, min: 1, max: 20 });

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const code = await page.getByLabel("リプレイコード").inputValue();
  await page.getByRole("button", { name: "コピー", exact: true }).click();
  await page.getByText("コピーしました。", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);

  await checkReplayPage(page, base + prefix, lastDeal, publicData.seed, code);

  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new DOMException("Blocked", "NotAllowedError"); };
  });
  await page.getByRole("button", { name: "コピー", exact: true }).click();
  await page.getByText("選択したコードをコピーしてください。", { exact: true }).waitFor();
  const selection = await page.getByLabel("リプレイコード").evaluate((input) =>
    input.value.slice(input.selectionStart, input.selectionEnd));
  assert.equal(selection, code);
  await page.locator("#restart").click();
  assert.equal(await page.locator("#replay").isVisible(), false);
  assert.equal(await page.locator("#replay-code").inputValue(), "");

  const mobile = await browser.newPage({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
  await checkPage(mobile, base + prefix);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const kindSize = await mobile.locator(".card-kind").first().evaluate((element) => getComputedStyle(element).fontSize);
  assert.ok(Number.parseFloat(kindSize) >= 18);
  await mobile.locator("#avoid").tap();
  assert.equal(await mobile.locator("#avoid").isEnabled(), false);
  const avoidedPile = mobile.locator('[data-pile="avoided"]');
  await avoidedPile.locator("summary").tap();
  assert.equal(await avoidedPile.getByRole("listitem").count(), 4);
  assert.equal(await avoidedPile.getByRole("listitem").first().isVisible(), true);
  console.log(`${summary.wins} wins, ${summary.moves} legal moves, scores ${summary.min}–${summary.max}; browser UI, Python observations, card piles, and exported replays match. Clipboard, random deal, and separate replay tab verified.`);
} finally {
  await browser?.close();
  server.close();
}

async function checkReplayPage(page, gameUrl, trace, seed, code) {
  const legacyCode = (payload) => "SC1." + Buffer.from(JSON.stringify(payload)).toString("base64url");
  assert.equal(code, legacyCode({ seed, dealId: trace.id, actions: trace.actions }));

  const scriptUrl = (url) => url.pathname.endsWith("/replay-page.mjs");
  let releaseScript;
  const scriptGate = new Promise((resolve) => { releaseScript = resolve; });
  const holdScript = async (route) => {
    await scriptGate;
    await route.continue();
  };
  await page.context().route(scriptUrl, holdScript);
  const [viewer] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: /リプレイ確認/ }).click(),
  ]);
  try {
    await viewer.getByRole("heading", { name: "リプレイ確認" }).waitFor();
    assert.equal(viewer.url(), gameUrl + "replay.html");
    assert.equal(page.url(), `${gameUrl}?deal=${trace.id}`);
    assert.equal(await page.getByLabel("リプレイコード").inputValue(), code);

    await viewer.setViewportSize({ width: 360, height: 800 });
    const input = viewer.getByLabel("リプレイコード");
    const check = viewer.getByRole("button", { name: "確認する" });
    assert.equal(await check.isEnabled(), false);
    await input.fill(` \n${code.slice(0, 70)}\n${code.slice(70)}\n`);
    releaseScript();
    await check.click();
    await viewer.getByRole("heading", { name: `配札 #${trace.id}` }).waitFor();
    assert.equal(await viewer.locator("#replay-count").textContent(), `${trace.actions.length} 手`);
    const steps = await viewer.getByRole("list", { name: "操作順" }).getByRole("listitem").allTextContents();
    assert.equal(steps.length, trace.actions.length);
    trace.actions.forEach((action, index) => {
      if (action === SKIP_ROOM) {
        assert.equal(steps[index], "部屋を回避");
        return;
      }
      const { room, potion_used: potionUsed } = trace.observations[index];
      const card = CARDS[room[action % ROOM_SIZE]];
      const labels = { monster: "素手で攻撃", weapon: "装備", potion: potionUsed ? "消費" : "飲む" };
      const operation = action >= ROOM_SIZE ? "武器で攻撃" : labels[card.kind];
      assert.equal(steps[index], `${card.label}${card.suit} を${operation}`);
    });
    assert.ok(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await input.fill("SC1.!");
    await check.click();
    await viewer.getByText(/リプレイコードを読み取れません/).waitFor();
    assert.equal(await viewer.locator("#replay-details").isVisible(), false);

    await input.fill(legacyCode({ seed: seed + 1, dealId: trace.id, actions: [8, 3, 0] }));
    await check.click();
    await viewer.getByText(/カード情報が見つからない/).waitFor();
    assert.deepEqual(await viewer.getByRole("listitem").allTextContents(), ["操作ID 8", "操作ID 3", "操作ID 0"]);
  } finally {
    releaseScript();
    await page.context().unroute(scriptUrl, holdScript);
    await viewer.close();
  }
}

function verifyReplay(page, trace, seed, checkUI) {
  return page.evaluate(async ({ trace: { id, deck, actions: sequence, observations, piles }, seed, checkUI }) => {
    const { CARDS, Game } = await import(new URL("./game.mjs", location.href).href);
    const replayCode = document.querySelector("#replay-code");
    const actions = [...document.querySelectorAll("button[data-action]")];
    const buttonByAction = new Map(actions.map((button) => [Number(button.dataset.action), button]));
    const cardCorners = [...document.querySelectorAll(".slot .card-corner:first-child")];
    const text = (selector) => document.querySelector(selector).textContent;
    const cardLabel = (id) => id ? CARDS[id].label + CARDS[id].suit : "";
    const pileViews = [...document.querySelectorAll("[data-pile]")].map((pile) => ({
      name: pile.dataset.pile,
      count: pile.querySelector(".pile-count"),
      list: pile.querySelector(".pile-cards"),
    }));

    function compare(actual, expected, context) {
      for (const [key, value] of Object.entries(expected)) {
        if (JSON.stringify(actual[key]) !== JSON.stringify(value)) {
          throw new Error(`${context}: ${key}, expected ${JSON.stringify(value)}, got ${JSON.stringify(actual[key])}`);
        }
      }
    }

    function observeUI() {
      return {
        room: cardCorners.map((corner) => corner.textContent),
        health: document.querySelector("#health-meter").value,
        weapon: text("#weapon"),
        weaponLimit: text("#weapon-limit"),
        dungeonCount: Number.parseInt(text("#dungeon"), 10),
        picks: text("#picks"),
        potionUsed: text("#potion") === "使用済み",
        legalActions: [...buttonByAction]
          .filter(([, button]) => !button.hidden && !button.disabled)
          .map(([action]) => action).sort((a, b) => a - b),
        score: document.querySelector("#result").hidden ? null : Number(text("#score")),
        outcome: document.querySelector("#result").hidden ? null : text("#outcome"),
      };
    }

    function verifyPiles(expected, context) {
      compare(game.cardPiles(), expected, context);
      if (!checkUI) return;
      const orderedDungeon = [...expected.dungeon].sort((first, second) => first - second);
      const expectedLists = {
        discard: expected.discard,
        avoided: expected.avoided,
        monster: orderedDungeon.filter((id) => CARDS[id].kind === "monster"),
        potion: orderedDungeon.filter((id) => CARDS[id].kind === "potion"),
        weapon: orderedDungeon.filter((id) => CARDS[id].kind === "weapon"),
      };
      for (const { name, count, list } of pileViews) {
        const cards = expectedLists[name];
        compare({
          count: count.textContent,
          cards: [...list.children].map((item) => item.textContent),
        }, {
          count: `${cards.length} 枚`,
          cards: cards.map(cardLabel),
        }, `${context} (UI ${name})`);
      }
    }

    function verify(game, expected, context) {
      const browserExpected = Object.fromEntries(Object.entries(expected).map(([key, value]) => [
        key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
        value,
      ]));
      compare(game.observe(), browserExpected, context);
      if (!checkUI) return;
      const { room, health, weapon, weaponLimit, dungeonCount, picksRemaining, potionUsed, legalActions, score, done, won } = browserExpected;
      const weaponLimitLabel = weaponLimit === 14 ? "すべて（14以下）" : `ランク ${weaponLimit} 以下`;
      compare(observeUI(), {
        room: room.map(cardLabel),
        health,
        weapon: cardLabel(weapon) || "なし",
        weaponLimit: `攻撃できる敵 ${weapon ? weaponLimitLabel : "—"}`,
        dungeonCount,
        picks: done ? "探索終了" : `あと ${picksRemaining} 枚`,
        potionUsed,
        legalActions,
        score,
        outcome: done ? (won ? "ダンジョン踏破" : "力尽きた") : null,
      }, `${context} (UI)`);
    }

    const game = new Game(deck);
    verify(game, observations[0], `Deal ${id}, start`);
    verifyPiles(piles[0], `Deal ${id}, start`);
    sequence.forEach((action, index) => {
      const context = `Deal ${id}, turn ${index + 1}, action ${action}`;
      const expected = observations[index + 1];
      if (!game.observe().legalActions.includes(action)) throw new Error(`${context}: illegal action`);
      game.step(action);
      if (checkUI) buttonByAction.get(action).click();
      verify(game, expected, context);
      verifyPiles(piles[index + 1], context);
    });
    if (!checkUI) return;

    const state = game.observe();
    if (!state.won) throw new Error(`Deal #${id}: expected win`);
    const match = /^SC1\.([A-Za-z0-9_-]+)$/.exec(replayCode.value);
    if (!match || replayCode.closest("#replay").hidden) {
      throw new Error(`Deal #${id}: missing replay code`);
    }
    const replay = JSON.parse(atob(match[1].replaceAll("-", "+").replaceAll("_", "/")));
    compare(replay, { seed, dealId: id, actions: sequence }, `Deal #${id} replay`);
    return state.score;
  }, { trace, seed, checkUI });
}
