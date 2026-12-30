# 一人称の手（tools/fp-hands）

## 腕と手のモデルを作り直す

`assets/fpArmsData.js`（手袋・腕当て・そでの右腕、指の骨入り、約2万三角形）を、3D Builds の部品から作る。左腕はゲーム側で左右反転して使う。

1. `python arm_shape.py <フォルダ> --rest` で、指を伸ばした腕の部品（Partdown）を書き出す。`--rest` を付けないと、見せる用（開いた手と握った手）になる
2. 3D Builds のコマンドで `<フォルダ> --built built.json` を実行し、三角形にする
3. 軽くして骨の重みを付ける

```
pip install numpy scipy fast-simplification trimesh embreex
python pack_arms.py built.json ../../assets/fpArmsData.js
python fingerless.py
```

最後の fingerless.py は、手袋の指先を切って肌を出す（設定画に合わせた指なしの手袋）。

骨の位置を変えるときは、arm_shape.py の指（FING）と pack_arms.py の FINGERS・THUMB を同じ値にする。手の厚みを変えたら、src/render/fpArms.js の HAND も合わせる。

## 撮った手の動きを取り込む（RGB MoCap）

1. [toyxyz/toyxyz_RGBMocap](https://github.com/toyxyz/toyxyz_RGBMocap) を Windows＋NVIDIA の PC で動かし、一人称の手の動画（ViDiHand2）から FBX を書き出す
   - 手の推定に使う MANO モデルは非商用ライセンス。商用で使うときは MANO の規約を確認する
2. FBX をゲームの指の動きに変換する（`assets/fpHandClips.js` に追記。同じ名前なら置き換え）

```
python fbx_to_clip.py <入力.fbx> <動きの名前> <使い道> [--class <銃の種類>] [--fps 30]
```

- 使い道: `reload`（装填中）・`cycle`（撃つたびのボルト・ポンプ）・`hold`（構えている間くり返す）・`bowDraw`（弓を引く度合いに合わせる）
- `--class` に銃の種類（rifle・shotgun など items.json の gunClass）を付けると、その種類の銃だけで使う
- 骨の名前は RightIndex1 … LeftThumb3、RightWrist（前に名前空間が付いていてもよい）。左右どちらかだけでもよい
- 動きが無い使い道は、今までどおり決めた指の形（src/render/fpArms.js の HAND_SHAPES）になる
