import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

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
const assets = new Set(["index.html", "style.css", "app.mjs", "game.mjs", "puzzles.json", "dungeon.webp"]);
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

async function checkPage(page, url) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.locator("#game").waitFor();
  assert.equal(await page.locator(".hero p").textContent(), "ひとり用のダンジョンカードゲーム。");
  assert.equal(await page.locator("#deal option").count(), 116);
  assert.equal(await page.locator("#health").textContent(), "20 / 20");
  assert.equal(await page.locator("#dungeon").textContent(), "40 枚");
  assert.equal(await page.locator("#avoid").isEnabled(), true);
  assert.deepEqual(errors, []);
}

server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { Math.random = () => 0.999999; });
  const firstDeal = String(traces.deals[0].id);
  const secondDeal = String(traces.deals[1].id);
  const lastDeal = String(traces.deals.at(-1).id);
  await checkPage(page, `${base}/?deal=${secondDeal}`);
  assert.equal(await page.locator("#deal").inputValue(), secondDeal);
  await checkPage(page, base + prefix);
  assert.equal(await page.locator("#deal").inputValue(), lastDeal);
  assert.equal(new URL(page.url()).searchParams.has("deal"), false);
  await checkPage(page, `${base}${prefix}?deal=unknown`);
  assert.equal(await page.locator("#deal").inputValue(), lastDeal);
  await checkPage(page, `${base}${prefix}?deal=${firstDeal}`);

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
  assert.equal(await page.locator("#result").isVisible(), false);
  await page.locator("#deal").selectOption(secondDeal);
  assert.notDeepEqual(await page.locator(".card-name").allTextContents(), firstRoom);
  assert.equal(new URL(page.url()).searchParams.get("deal"), secondDeal);
  await page.locator("#avoid").click();
  await page.getByRole("button", { name: "ランダム配札" }).click();
  const randomDeal = await page.locator("#deal").inputValue();
  assert.notEqual(randomDeal, secondDeal);
  assert.ok(traces.deals.some(({ id }) => String(id) === randomDeal));
  assert.equal(new URL(page.url()).searchParams.get("deal"), randomDeal);
  assert.equal(await page.locator("#dungeon").textContent(), "40 枚");
  assert.equal(await page.locator("#avoid").isEnabled(), true);
  await checkPage(page, page.url());
  assert.equal(await page.locator("#deal").inputValue(), randomDeal);

  const summary = await page.evaluate(async ({ deals, edges }) => {
    const { CARDS, Game } = await import(new URL("./game.mjs", location.href).href);
    const publicData = await (await fetch("./puzzles.json")).json();
    const picker = document.querySelector("#deal");
    const restart = document.querySelector("#restart");
    const replayCode = document.querySelector("#replay-code");
    const actions = [...document.querySelectorAll("button[data-action]")];
    const buttonByAction = new Map(actions.map((button) => [Number(button.dataset.action), button]));
    const cardCorners = [...document.querySelectorAll(".slot .card-corner:first-child")];
    const text = (selector) => document.querySelector(selector).textContent;
    const cardLabel = (id) => id ? CARDS[id].label + CARDS[id].suit : "";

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

    function verify(game, expected, context, checkUI) {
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

    compare({ ids: publicData.puzzles.map(({ id }) => id) }, { ids: deals.map(({ id }) => id) }, "HTTP JSON");
    const published = new Map(publicData.puzzles.map(({ id, deck }) => [id, deck]));
    const scores = [];
    let moves = 0;
    for (const { id, deck, actions: sequence, observations } of [...deals, ...edges]) {
      const checkUI = typeof id === "number";
      if (checkUI) {
        compare({ deck: published.get(id) }, { deck }, `Deal #${id} HTTP JSON`);
        picker.value = String(id);
        picker.dispatchEvent(new Event("change"));
        restart.click();
      }
      const game = new Game(deck);
      verify(game, observations[0], `Deal ${id}, start`, checkUI);
      sequence.forEach((action, index) => {
        const context = `Deal ${id}, turn ${index + 1}, action ${action}`;
        const expected = observations[index + 1];
        if (!game.observe().legalActions.includes(action)) throw new Error(`${context}: illegal action`);
        game.step(action);
        if (checkUI) buttonByAction.get(action).click();
        verify(game, expected, context, checkUI);
      });
      if (checkUI) {
        const state = game.observe();
        if (!state.won) throw new Error(`Deal #${id}: expected win`);
        const match = /^SC1\.([A-Za-z0-9_-]+)$/.exec(replayCode.value);
        if (!match || replayCode.closest("#replay").hidden) {
          throw new Error(`Deal #${id}: missing replay code`);
        }
        const replay = JSON.parse(atob(match[1].replaceAll("-", "+").replaceAll("_", "/")));
        compare(replay, { seed: publicData.seed, dealId: id, actions: sequence }, `Deal #${id} replay`);
        scores.push(state.score);
        moves += sequence.length;
      }
    }
    return { wins: scores.length, moves, min: Math.min(...scores), max: Math.max(...scores) };
  }, traces);

  assert.deepEqual(summary, { wins: 116, moves: 6053, min: 1, max: 20 });

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const code = await page.getByLabel("リプレイコード").inputValue();
  await page.getByRole("button", { name: "コピー", exact: true }).click();
  await page.getByText("コピーしました。", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);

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
  console.log(`${summary.wins} wins, ${summary.moves} legal moves, scores ${summary.min}–${summary.max}; browser UI, Python observations, and exported replays match. Clipboard and random deal verified.`);
} finally {
  await browser?.close();
  server.close();
}
