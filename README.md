# Scoundrel

AlphaScoundrel の固定配札116件から選んで遊べる、ひとり用のダンジョンカードゲームです。

[GitHub Pages で遊ぶ](https://idunafu.github.io/scoundrel-web/)

## ローカルで遊ぶ

```sh
python3 -m http.server 8000 --directory docs
```

`http://localhost:8000/` を開くと、ランダムな配札で始まります。配札を選ぶと URL に `?deal=14` のような配札IDが入り、リンクから同じ配札を開始できます。

## リプレイの記録

勝利画面の「コピー」で、その配札と選んだ行動をリプレイコードとして保存できます。`SC1.` に続く部分は、配札セットの `seed`、`dealId`、操作順の `actions` を含む JSON をパディングなしの Base64URL で表したものです。行動IDは `docs/game.mjs` の `Game.step` に渡す値です。

## ブラウザの受け入れテスト

Node.js と Python 3.10 以降を用意します。テストは隣の `AlphaScoundrel` のシミュレータと、同プロジェクトの `dist/all-policies-52003/solvable-unsolved-deals.json` を参照します。

```sh
npm install --no-save --no-package-lock playwright
npx playwright install --only-shell chromium
node tests/replay.mjs
```

AlphaScoundrel が別の場所にある場合は、`node tests/replay.mjs /path/to/AlphaScoundrel` を実行します。元データも別の場所にある場合は、第2引数にそのJSONファイルを指定できます。

## 公開

GitHub Pages の公開元は `main` ブランチの `/docs` です。ビルド手順は不要です。
