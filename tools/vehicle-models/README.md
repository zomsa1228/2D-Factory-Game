# 乗り物のモデル（tools/vehicle-models）

工場輸送のトラック・蒸気機関車・オフロードの探索車は、Claude の 3D Builds で作った自作のモデルです。

- `parts/*.part.txt` … 部品の形（1部品1色、単位 mm、Z が上、正面が -Y、1ブロック = 100mm）
- `parts/*.asm.txt` … 部品を組み立てた姿（見た目の確認用）
- `convert.mjs` … 部品の STL を、ゲームが読む `assets/vehicles/logiVehicleData.js` にまとめる

形を変えるときは、3D Builds で部品を直し、部品ごとに STL を書き出してから変換します。

```sh
npm i meshoptimizer
node convert.mjs <STLのフォルダ> ../../assets/vehicles/logiVehicleData.js
```
