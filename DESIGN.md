---
version: alpha
name: Field Console
description: 工場を組み立てる人が、現場で手に持つ測量・運搬の操作盤。暗い鋼板に細い計測線、操作は安全色の橙だけ。
colors:
  primary: "#f08a2c"
  on-primary: "#160c03"
  primary-dim: "#a8701f"
  line: "#7fd6ff"
  line-dim: "#3f6b7f"
  teal: "#63e3d1"
  chart-make: "#2fa89a"
  chart-use: "#9a86e8"
  surface: "#151b20"
  surface-raised: "#1f272e"
  well: "#11161a"
  edge: "#3f454b"
  edge-strong: "#575c62"
  ink: "#e3e6e8"
  ink-dim: "#a7adb2"
  ink-faint: "#8c9297"
  good: "#8fd4a0"
  warn: "#f2876a"
  hazard: "#e2a23b"
typography:
  title:
    fontFamily: M PLUS 1
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: M PLUS 1
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: M PLUS 1
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.4
  note:
    fontFamily: M PLUS 1
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
  readout:
    fontFamily: Share Tech Mono
    fontSize: 13px
    fontWeight: 400
    letterSpacing: 0.04em
rounded:
  none: 0px
  cut: 10px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  touch: 44px
components:
  button:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.cut}"
    padding: 8px 12px
    height: 36px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.cut}"
    padding: 8px 14px
    height: 36px
  button-icon:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    size: 36px
  input:
    backgroundColor: "{colors.well}"
    textColor: "{colors.ink}"
    height: 36px
  button-touch:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    size: "{spacing.touch}"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.cut}"
    padding: 16px
  panel-note:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-dim}"
  panel-help:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink-faint}"
  well:
    backgroundColor: "{colors.well}"
    textColor: "{colors.ink}"
  selected-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.line}"
  fluid-readout:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.teal}"
  status-good:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.good}"
  status-warn:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.warn}"
  hazard-stripe:
    backgroundColor: "{colors.hazard}"
    textColor: "{colors.on-primary}"
---

# DESIGN.md — Logistories（工場自動化ゲーム プロトタイプ）

このファイルは、画面（HUD・パネル・建築メニュー）を作り直すときのルールです。上の YAML が正しい値で、`styles/game.css` の `:root` の変数はこの値と一致させます。
形式は Google の DESIGN.md（alpha）。`npx @google/design.md lint DESIGN.md` で確かめられます。

## Overview

ゲームのコンセプトは「スマートフォンでも動く高クオリティな自動化ゲーム」です。物量で押し切るのではなく、配線や物流（ベルト・電線・トラック・鉄道の引き回し）を改善しながら進めます。設備そのもののアップグレードで解決するゲームではありません。UIもこれに合わせて、スマホ横画面で操作しやすいことと、流れの状態（どこが詰まっているか・足りないか・余っているか）が読み取りやすいことを優先します。

主題は「現場で使う操作盤」です。プレイヤーは荒れた土地に工場を組み立てる作業員で、UIはその人が手に持つ測量・運搬の端末として振る舞います。
見た目の手がかりは、配送と測量の道具に共通する要素です。暗い鋼板、角を斜めに切った板、細い計測線、目盛り、安全色の橙を使います。

- 3D画面が主役です。UIは四隅と下端に寄せ、画面の中央は空けておきます。
- 大胆にするのは1か所だけにします。それは「切り欠いた板と、上辺を走る水色の計測線」です。ほかは静かに、規則どおりに作ります。
- 装飾のための線は描きません。線や目盛りは、区切り・進み具合・選択中を示すときだけ使います。

## Colors

配色は Adobe Leonardo（@adobe/leonardo-contrast-colors 1.1.0）で、地色 `surface` に対するコントラスト比を先に決めて作っています。比はすべて WCAG の式で確かめています。

- **surface (#151b20)**: パネルの地。3D画面の上では 92% の不透明度で重ねます。
- **surface-raised (#1f272e)**: ボタンや、パネルの中で一段上がった板。
- **well (#11161a)**: 入力欄やスロットのように、一段へこんだ所。
- **edge / edge-strong (#3f454b / #575c62)**: 枠線。文字には使いません。
- **ink (#e3e6e8, 13.9:1)**: 本文と見出し。
- **ink-dim (#a7adb2, 7.7:1)**: 補足、ラベル。
- **ink-faint (#8c9297, 5.1:1。raised の上で 4.6:1)**: 一番弱い文字です。これより暗い文字は使いません。半透明（opacity）で文字を弱めるのも禁止です。
- **primary / amber (#f08a2c, 6.9:1)**: 押す操作の色です。1画面に主ボタンは1つだけにします。主ボタンの文字は on-primary（7.7:1）を使います。
- **line (#7fd6ff, 10.7:1)**: 選択中、進み具合、計測線、情報の強調に使います。
- **line-dim (#3f6b7f)**: 区切りの細線。
- **teal (#63e3d1)**: 液体と電気の読み値。
- **chart-make / chart-use (#2fa89a / #9a86e8)**: グラフの系列だけに使います（発電 / 消費）。隣り合っても色覚によらず見分けられ、地との比は 3:1 以上です。面と線でも形を変え、名前と値を必ず添えます。上限や目安は ink-faint の点線にします。
- **good / warn (#8fd4a0 / #f2876a)**: 結果と注意。色だけに頼らず、必ず言葉かアイコンも添えます。
- **hazard (#e2a23b)**: 黄黒の警告帯だけに使います。

## Typography

- **M PLUS 1**: 本文、ラベル、見出しのすべてに使います。角のあるゴシックで、操作盤の刻印に近い書体です。
- **Share Tech Mono**: 数値の読み値（個数、毎分、MW、座標）にだけ使います。ラベルには使いません。
- 見出しは 18px/700、本文は 14px、ラベルは 13px、補足は 12px です。12px より小さい文字は作りません。
- 英字を大文字だけで並べるラベルは作りません（日本語のUIなので、そもそも不要です）。

## Layout

- 四隅に寄せます。左上は課題、右上は方角とメニュー、下端の中央はホットバーと体力、右下は負荷表示です。
- パネルは画面中央に1枚だけ開きます。PCでは最大幅 520px です。スマホ横画面では高さに合わせ、右側に寄せたシートにして、左の仮想スティックを隠しません。
- 余白は 4/8/12/16px の段階だけを使います。
- 画面の中のボタン・入力欄・選択欄・タブの高さは `--control-h`（PC 36px、スマホ 32px。スマホのパネルはさらに 0.8 倍）にそろえます。見出しの横や行の中の小さいボタンは `--control-h-sm`（28px / 26px）です。横に並べる物は上端と高さをそろえ、高さを画面ごとに決めません（`styles/v100.css` の末尾）。
- 右上の✕は全画面で同じ大きさ（`--close-size`: PC 36px、スマホ 28px）、枠の内側の端から上と右に `--close-gap`（8px）です。`.ui-close-x` を枠の直下か見出しに置くだけで決まります。画面ごとに大きさや位置を書きません。見出しは✕の左まで、続く中身は✕の下から始めます。
- 数値と単位は途中で折り返しません。補足（ボーナスの分など）は別の段に小さく出します。幅を決めた枠に余白を足すときは `box-sizing: border-box` を付けます。
- 名前の長さで幅が変わらないように、同じ役目のボタンは同じ幅の列に並べます。品物の名前は「…」で切らず2段まで使って全部出します。「（…）」の補足は下の段に小さく出します。
- 文字は語の途中や最後の1文字だけで折り返しません。短い名前・ボタンは1行に収まる言葉にします。
- タッチの押せる所は 44px 以上にします。スマホでもアイコンだけにせず、アイコンの下に短い名前を添えます。ボタンは横に流さず、折り返して最初から全部見せます（2.38.0、UX-rule.md）。
- 端末のセーフエリア（ノッチ）を避けます。
- スマホ縦画面（幅600px以下）: 上端にメニューをアイコンと短い名前で1列に並べ、その下の左に課題、その下に通知を出します。下端は左にスティック、右に丸ボタンの弧、中央にホットバーです。建築メニューは画面の下半分までのシートにし、高さは中身に合わせ、操作の列は常に下端に見せます。設備は小分類の見出しごとに名前だけの小札で並べ、大きさと素材は選んだ物の1行に出します。
- スマホの操作（2026-11-30、スマホFPSでよくある配置）: 左は浮動スティック（左の移動ゾーンのどこでも触った所に出る。オートラン・ダッシュ固定は2026-11-30に廃止）。右下は一番大きい「使う」（射撃ボタンの位置、橙の輪）を中心に、ジャンプ・スライド・ダッシュを丸ボタンで弧に並べます。ボタンは半透明の地に細い線の輪と目盛り。位置・大きさ・透明度は操作説明の「ボタン配置を編集」で変えられ、縦横の画面ごとに保存します（styles/mobile-hud.css、src/ui/touchControls.js）。
- 車両に乗っている間は、歩き用のスティックとボタン、ホットバーを隠し、左下にハンドル（← →）、右下にブレーキとアクセルを出します。

## Elevation & Depth

影で浮かせるのではなく、明るさの段で重なりを表します。段は well、surface、surface-raised の3段です。
3D画面の上に重ねる板だけは、背景を少し透かします（surface を 92% にします）。ぼかしは使いません。重いからです。

## Shapes

- 角は丸めません。板とボタンの右下（大きな板は左上も）を 10px 斜めに切り落とします。
- 選択中は、上辺または左辺に 2〜3px の line の帯を付けます。
- アイコンは Lucide（ISC）を使います。24 の格子の上で線の太さは 2、線の端は square、角は miter にして、文字と同じ硬さにそろえます。アイコンの代わりに記号の文字（⟲ ♪ ▲ など）を使うのは禁止です。

## Motion & Micro-interaction

動きは、操作に答えるときだけに使います。

- 押す: 90ms で 1px 沈みます。
- パネル: 開くときは 180ms で下から 8px 上がり、閉じるときは 140ms で消えます。
- 通知: 220ms で横から入ります。
- 自分から動くものは、注意を引く必要があるもの（課題の完了、危険）だけにします。
- `prefers-reduced-motion` のときは、移動をなくして色の変化だけにします。
- 通知の色と音は、意味を全画面でそろえます。warn（三角の印・注意の音）＝できなかった・気を付ける、good（丸にチェックの印・成功の音）＝操作がうまくいった、info（印も音もなし）＝知らせ・操作の案内。設置音など、その操作の音が鳴ったときは成功の音を重ねません。
- 音も同じ考え方です。操作した結果に必ず短い音を付けます（効果音ラボ、`src/core/audio.js`）。

## Voice & Content Strategy

- ボタンは、押すと何が起きるかを動詞で書きます（「設置する」「納品する」）。通知も同じ言葉で書きます（「納品しました」）。
- できない理由は、何が足りないか・どうすればよいかで書きます（「素材が足りません（鉄板×2）」）。謝る言葉や、あいまいな言い方は使いません。
- キーボードの割り当ては、ボタンの名前の後ろに小さく添えます（「回転 R」）。

## Components

- **ボタン** → `@styles/game.css#.btn`: button、button-primary、button-icon、button-touch
- **パネル** → `@src/ui/panels.js`: panel、panel-note、well
- **アイコン** → `@src/ui/icons.js`: `icon(name)` で SVG を作ります。
- **ホットバー** → `@src/ui/hud.js`: スロットは well です。選択中は line の帯を付けます。道具はアイコンで、アイテムは色の札で示します。

- **状態ランプ** → `@src/render/statusLamps.js`: 設備の正面の右の角の信号塔。緑 #5fe08a=動作、橙 #f0a33a=待ち、赤 #ff4a3d=停止（赤だけ明滅）。
- **搬入出口** → `@src/render/transportModels.js#portMarker`・`@src/render/portHoles.js`: ベルトの出入り口は高さ1ブロックの穴（幅0.84・奥行き0.5。高さ1.2未満の設備だけ0.84）。縁の色で搬入 #4fd1b8・搬出 #f08a2c、燃料口は上の縁が黄黒の縞。穴の上に向きの矢印。
- **倉庫の枠** → `@styles/game.css#.slot-grid--named`: 倉庫とクラウド倉庫は、アイコンの下に品名を 10px・2行までで出します。個数はアイコンの右下です。持ち物の枠は品名を出しません。
- **品物のポップアップ** → `@styles/game.css#.item-popup`: 板の色に line の細い枠。1行目に品名と分類、2行目から説明を出します。品物の上に出し、入らなければ下に出します。押せる所のじゃまをしないよう、操作は受け取りません。
- **電力不足の表示** → `@styles/game.css#.power-alert`: 電力網が止まっている間、上の中央に出し続ける板。枠と文字は warn、左端に黄黒の警告帯、稲妻のアイコン。再開ボタンはふつうのボタンの色（主ボタンにしない）。通知はこの下に出す。
- **BGM の曲名** → `@styles/v100.css#.bgm-title`: 曲が始まったときに5秒だけ出す通知と同じ板。右上のメニューの下に右寄せで置き、音符のアイコンだけ line の色にする。音は鳴らさない。スマホの縦画面では通知の列の右端、横画面の建築中は建築メニューの左に出す。
- **How To の印** → `@styles/v100.css#.howto-mark`: 課題の札（案内の札）のすぐ下に出す板。枠は line、左に電球のアイコン、右上の✕はほかの画面と同じ .ui-close-x。電力不足の表示と通知は、印に当たるときだけ印の下へずらす。
- **ヒント集の図** → `@src/ui/howtoScenes.js`: 真上か横から見た線の図。下地は well、注目する物だけ line の枠と札。動きを減らす設定のときは止まった絵で見せる。
- **電力グラフ** → `@src/ui/powerView.js`: 発電は面、消費は線、最大発電は点線、止まっていた時間は warn の薄い帯。指した時刻の値は上の凡例の横に出す。
- **一時停止の画面** → `@src/ui/pauseMenu.js`: 後ろの工場が見えるよう、暗くするのは 35% まで。上辺は line。
- **敵の突進の予告** → `@src/render/enemyRenderer.js#ChargeFloor`: 突進が通るマスの床を1マスずつ塗る。面 #b8590f、縁 #ffc074。溜めが進むほど濃くなる。
- **停車位置** → `@src/render/statusLamps.js#StopMarkings`: 白い枠と斜線の地面の模様。

## Do's and Don'ts

- Do: 文字は ink、ink-dim、ink-faint の3段だけで弱めます。
- Do: 新しい色が要るときは、Leonardo で surface に対する比を決めてから足します。
- Do: PC、スマホ横画面（844×390）、スマホ縦画面（390×664）で、Playwright のスクリーンショットを撮って確かめます（tests/ui-ops.js）。
- Don't: opacity で文字を薄くしない。押せない項目は ink-faint と点線の枠で示します。
- Do: 新しく解放された設備には、line の地に「新」の札（.new-mark）を付けます。
- Do: 素材・チケットが足りない物は、文字を ink-faint、枠を点線にするだけにします。赤・灰色・半透明にはしません。建築メニュー・作業台・ショップ・建築メモで同じです（.is-short）。
- Don't: 未解放の設備を建築メニューに出さない（解放されたら現れる）。
- Don't: カードに影や角丸を付けない。グラデーションで飾らない。
- Don't: 主ボタン（橙）を1画面に2つ以上置かない。
- Don't: 記号の文字をアイコンの代わりにしない。
- Do: ✕（アイコン x）は「閉じる」だけに使います。飛ばすは skip-forward、対象を選ぶのをやめるは locate-off、消すは trash-2 にし、言葉も添えます。
