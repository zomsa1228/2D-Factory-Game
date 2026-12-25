# 素材サイトのモデルの変換（tools/site-models）

Free Game 3D Assets（https://3d.freegameui.net/ 、全素材 CC0）の GLB を、ゲーム用の軽いデータ（`assets/site/*.js`）にする道具です。

- 色はテクスチャから頂点色に焼き込みます（工場の設備と同じ作り。1モデル＝1メッシュ）。
- 葉・草・花びらのように切り抜きのある部品だけ、小さなアトラス画像（webp）に残します。
- 面の数は `simplify`（減らす割合）・`cardKeep`（葉の板を残す割合）で減らします。

## 使い方

```sh
npm i @gltf-transform/core @gltf-transform/extensions sharp meshoptimizer
node fetch.mjs                                   # cfg が使う GLB を downloads/ に取ってくる（downloads/ はリポジトリに入れない）
node convert.mjs cfg/nature.json ../../assets/site/natureModelData.js
node convert.mjs cfg/items.json ../../assets/site/itemModelData.js
node convert.mjs cfg/vehicles.json ../../assets/site/vehicleModelData.js
```

## cfg の項目

| 項目 | 意味 |
|---|---|
| `nodes` / `exclude` | 使う部品の名前（`*` で前方一致）／除く部品の前方一致 |
| `height` / `width` / `length` / `scale` | 大きさのそろえ方（高さ・横幅・いちばん長い辺・倍率） |
| `fitZ` / `yCenter` | 長い向きを Z の範囲に合わせる・高さの中心（手に持つ武器の握り位置を合わせる） |
| `origin` | 置き方の原点を決め打ち（車体と車輪のように別のモデルを同じ座標で合わせる） |
| `rotX` / `rotY` / `rotZ` / `mirrorX` | 向き（度）・左右反転 |
| `simplify` / `simplifyError` / `weld` / `sloppy` | 面を減らす |
| `cardKeep` / `foliageNormals` | 葉・草の板を間引く／法線を外向きにそろえる |
| `gain` / `metalLift` | 頂点色の明るさ／金属の持ち上げ |
| `tint` / `leafTint` | 材質ごとの色の調整 `{ 材質名: [r, g, b] }`／葉の色の調整 `[r, g, b]`（アトラスの色に掛ける。0〜1） |
