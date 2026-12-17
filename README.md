# Logistories（ロジストーリーズ）

ブラウザで遊べる3D工場自動化ゲームです。物量で押し切るのではなく、ベルトや電線、物流ルートの引き方を見直しながら工場を育てていくゲームを目指しています。

- 見た目: ローポリ3Dに、線と幾何学模様の入った無骨なデザイン
- 動く環境: PC（キーボード・マウス）、スマホ（縦・横）、Xbox 系コントローラー（iOS・Android・Windows・Mac のブラウザ）
- 技術: Babylon.js 8（WebGL 2）と素の JavaScript（ES Modules）。ビルドは不要です

## 起動方法

ES Modules と `fetch` で JSON を読むので、ファイルを直接開くのではなく簡易サーバーで配信してください。

```sh
python3 -m http.server 8000
# ブラウザで http://localhost:8000/index.html を開く
```

Babylon.js（`vendor/babylonjs/`、8.40.0）とフォント（`vendor/fonts/`）は同梱しているので、ネットにつながっていなくても動きます。URL に `?seed=好きな文字` を付けるとタイトル画面を飛ばしてそのシードでワールドを作り、`?creative=1` を付けるとクリエイティブモードで始まります（`?title=0` でもタイトル画面を飛ばせます）。

### タイトル画面

開くとまずタイトル画面が出ます。ワールドの読み込みは、ここで始め方を選んでから行います。

- **ニューゲーム**: ワールドの大きさとシード値を選んで新しいワールドを作ります。ブラウザ内に前回のセーブがあるときは上書きになるので、2回押して確かめます
- **ロード**: 前回の続き（ブラウザ内のセーブ）、JSON ファイル、貼り付け、動作テスト用セーブから選んで始めます
- **オプション**: ゲーム中と同じオプション画面（設定・操作の割り当て・操作説明）。Mod はゲームの中のオプションで切り替えます
- マウス・タッチのほか、キーボード（↑↓ で選ぶ・Enter で決定・Esc で戻る）とコントローラー（十字で選ぶ・A で決定・B で戻る）で操作できます

### オフラインで遊ぶ・ホーム画面に追加する

`sw.js`（サービスワーカー）が、最初に開いたときにゲームのファイルを全部キャッシュします。2回目からはネットなしでも起動します（ネットがあるときは最新版を取りに行きます）。`https://` で公開したページか `http://localhost` で開いたときだけ働きます。

- iPhone・iPad: Safari で一度開き、共有ボタン →「ホーム画面に追加」。以後はホーム画面のアイコンからオフラインでも起動します。ホーム画面版のセーブは Safari とは別の保存場所になるので、引き継ぐときはセーブ画面のQR転送を使ってください。
- ファイルを足したり変えたりしたら、公開前に `python3 tools/make-sw.py` で `sw.js` を作り直します（初回にキャッシュする一覧と版番号）。

## 遊び方

1. **採取する**: Hub の近くの鉄鉱石の鉱床や木に近づいて採取します。輪が円に重なる瞬間に押すと多く取れます（リズムに合わせて押し続けると連続ボーナス）。ピッケルと斧は装備枠に入っていれば、何を持っていても鉱石・木の近くで使えます
2. **電気を通して設備を動かす**: Hub の発電所に木材などの燃料を入れ、「Hub の接続口 → 電柱 → 設備の接続口」と電線（1本にワイヤー1個）でつなぎます。製錬炉で鉄鉱石を鉄インゴットに、製作機で鉄板やロッドにします。Hub の作業台で手作りもできます
3. **納品して解放する**: Hub の「納品」で持ち物から倉庫へ入れて打ち上げ、シャトルが戻ると新しい設備が解放されます（Hub にベルトで流し込む自動納品はありません）
   - フェーズ0（チュートリアル7段階）: 手動加工 → 製作機 → 発電 → 自動化（採掘機・ベルト）→ 装備 → 料理 → 仕上げの納品。設備どうしは必ずベルトでつなぎます（隣に置いても直接は受け渡されません）。スキップすると、各段階で建てるはずだった設備の材料がもらえます
   - フェーズ1〜6: 各フェーズの作業を好きな順に選び、納品してシャトルが戻ると設備が解放されます（納品→解放）。前の作業で解放された設備を使う作業は、その作業を終えるまで鍵がかかっています
   - チュートリアルのあと: 軌道エレベーターでは便ごとに納品物と数がランダムに決まる大量の納品ができ、送るとチケットがもらえます（シードで決まり、セーブに残ります）。Hub の「納品」の下には、解放済みの製品から1つ選ばれるランダムタスクが1件出ます（納品でチケット、引き直しは無料で30秒に1回）。最初から置ける「三次元チャレンジ端末」では、現れた排出口から投入口までベルトで品物を運ぶ課題に挑め、クリアでチケットと称号がもらえます。チケットは Hub のショップで使います
4. **工場を広げる**: ベルト、分岐機・合流機、電力と蓄電池、倉庫、液体とパイプ、トラックとコンテナ、鉄道、クラウド保管を使ってラインを組み、見直していきます
5. **農場・牧場をつくる**: 畑土台に作物を植え、柵で囲った牧場で家畜を育てます。信号回路で水を流して収穫を自動化できます（下の「農場・牧場と信号回路」）

### 持ち物と装備

- 持ち物は 9×3＝27枠。1枠64個まで（装備は1枠1個）です。枠のアイコンをドラッグするか、枠を選んで別の枠を押すと移動します（同じ物は重ね、違う物は入れ替え）
- **倉庫・設備・乗り物との出し入れはスタック単位**: 倉庫・設備・車両・列車・駅の画面の下に持ち物の枠が並び、アイコンをドラッグして1スタックずつ出し入れします（スマホは長押ししてからドラッグ、コントローラーは A で選んで A で置く）。選ぶと出る「スタック分割」の帯で 1個・半分・全部・個数指定を決め、空いた枠に置くと分けられます。PCは右クリックで半分を選び、Shift＋クリックかダブルクリックで反対側へ全部送ります
- **弾の表示**: 銃を持っている間、体力ゲージの左に「弾のアイコン 予備の弾数（マガジン換算）」「銃のアイコン 装填数/弾倉」を出します（例: 60(3)  10/20）
- 上の装備枠にピッケル・斧を入れておくと、何を持っていても採取できます
- ホットバー（1〜9）には武器・道具・携帯食を登録できます。武器や道具は使っていない間は背中に背負います
- 装備製作台で作れるもの: 短剣、剣、槍、オブジェクトスキャナー、起爆装置、チェーンソー、黒色火薬・弾。携帯食は Hub のクラフトテーブルで作ります
- 武器は範囲と単体に分かれます。近接: 剣・短剣=前の範囲をまとめて斬る、槍=向いた方向へ一直線に突き、最初の1体だけ（届く3.5m）。銃: ショットガン=8粒が広がる、ほかは1発ずつ
- **銃（16種）**: アサルトライフル（M38・AK-214）、バトルライフル（SCR-17・Ak 6D）、サブマシンガン（MP-46）、マークスマンライフル（Mk 22 EBR・SVD-T）、スナイパーライフル（SV-96・M2018 ESR・RSR-1）、ショットガン（M37A1・M1018・SS-12）、拳銃（P16・M1911A3）、リボルバー（MR-44）。銃とアタッチメントは**銃作業台だけ**で作れ、フェーズを進めると作れる物が増えます
- 射撃モードは銃ごとに決まっています（フルオート・単発・3点バースト）。ボルトアクションは撃つたびにボルトを操作し、ポンプ式は撃つたびにポンプを引きます
- **弾は8種類**（アサルトライフル弾・バトルライフル弾・SMG弾・DMR弾・狙撃弾・散弾・拳銃弾・リボルバー弾）で、銃の種類ごとに使う弾が決まっています。黒色火薬＋鉄のロッドから組立機・装備作業場で作ります。クリエイティブでは弾を使いません
- **装填**は種類ごとに動きが違います: マガジン交換、AK式（前を引っ掛けて回してはめる）、ボルト＋マガジン、1発ずつ（ポンプ式・セミオートのショットガン、リボルバー）、中折れ（2発）。1発ずつ込める銃は、込めている途中でも撃てば止まります
- **アタッチメント（ガンスミス台）**: サイト・マズル・アンダーバレルの3部位に、部位ごとの枠数（今は仮に各1）まで付けられます。サイトはアイアンサイト・ドットサイト・ホロサイト・スコープ（1.5〜8倍）で、覗くと倍率とレティクルが変わります。マズルは反動・ばらつきと「気づかれる距離」（何も付けないと60マス、コンポジットサプレッサーは15マス）を変え、グリップは反動を減らします（スタビーグリップは構える速さも上がります）。撃った音が届いた家畜は逃げます
- 単発の銃の狙い: PCは左クリックを押したままカーソルの方向を決めて離すと発射、スマホは攻撃ボタンを押したまま指をずらして方向を決めて離すと発射、コントローラーは RT を押したまま右スティックで方向を決めて離すと発射。ずらさずに離すと向いている方向へ撃ちます
  - **ソナー**: いつでも使える常備機能です。探す資源を選ぶと近い鉱床を順に見つけます
  - **オブジェクトスキャナー**: 止まっている設備・未使用の鉱床・木・車両・標的のうち、一番近いものの方向と距離を出し続けます
  - **起爆装置**: 短く押すと爆薬を置き（最大3個）、長押しで起爆します。範囲の木を倒しますが、設備は壊しません
  - **チェーンソー**: 押している間、周り半径5mの木をまとめて切り倒します。燃料は固形バイオ燃料です
- 敵はまだいません。戦闘の練習用に標的があり、家畜も攻撃できます。攻撃はロックオンせず、自分で狙って当てます
- 落下ダメージは3ブロックを超えた分から、1ブロックごとに5です（体力100）

### 乗り物

| 乗り物 | 特徴 |
|---|---|
| トラック | 倉庫と同じ48スタックの荷台を持つ。トラック用の道とトラックターミナルで路線を組んで自動運転できる。燃料で走る |
| コンテナトラック | コンテナ1個をそのまま載せる。コンテナターミナルで列車とコンテナごと受け渡しする |
| 探索車 | 移動用の速い車。積み荷・自動運転なし。燃料で走る |
| 液体輸送トラック | 液体や気体をタンク（2400m³）で運ぶ。積めるのは1種類だけ。液体トラックターミナルで積み下ろしし、路線で自動運転できる。体力があり、速くぶつかると傷み、0で大破する（積荷が気体なら大爆発） |
| 貨物列車 | 先頭車の後ろにコンテナ車（コンテナ2個）・タンク車をつないだ列車。貨物駅・コンテナターミナルで積み下ろしして自動運転 |
| 旅客列車 | 先頭車の後ろに客車をつないだ列車。止まっているときに乗れる |

- 燃料は木材・バイオマス・固形バイオ燃料・石炭・石油コークス・パック燃料（ターボ・ロケットも）・水素ボンベ。トラックターミナルや旅客駅の燃料置き場に入れておくと自動で給油します
- 乗るとエンジンをかける演出があり、燃料切れでエンストします
- 路線はターミナル・駅の画面の「路線」タブか、トラックの画面で作ります。停車地の順に回ります
- **トラックターミナル**（4×4）は西の2列がトラック用の道になっていて、両端の紫の矢印に道をつなげるだけで使えます。東の2列は48スタックの荷物置き場で、「積む」はベルトで届いた品物を止まったトラックの荷台へ、「降ろす」は荷台の品物を置き場へ移します（1秒に4スタック分。出し入れの間は発車を待ちます）。トラックの荷台は、トラックの画面で持ち物とドラッグしても出し入れできます
- **液体トラックターミナル**（4×4）はトラックターミナルと同じく西の2列が道で、東の2列が1200m³のタンクです。「積む」は後ろの左の入口のパイプで届いた液体・気体を、止まった液体輸送トラックのタンクへ入れます。「降ろす」はトラックのタンクの中身を後ろの右の出口のパイプへ出します（1秒に100m³。出し入れの間は発車を待ちます）
- **事故**: 液体輸送トラックだけ体力（100）があります。時速18kmより速く壁・設備・木などにぶつかると傷み、0で大破して消えます。積荷が気体（空気・窒素・酸素・水素・アンモニア）なら大爆発し、近く（10マス）にいると倒れます。燃料・原油などの燃える液体なら小さな爆発（4マス、ダメージ40）、水などはこぼれるだけです。トラックの画面で鉄板10個を使って修理できます
- **コンテナターミナル**（6×8）は西から線路2列・コンテナ置き場2列・道2列が一体になっています。「載せ替え」にしておくと、列車が降ろしたコンテナをコンテナトラックへ、コンテナトラックが降ろしたコンテナを列車へ渡します。相手がまだ来ていないときは置き場（4個）で待たせます
- 古いセーブのトラックが積んでいたコンテナの中身は荷台へ移ります。旧型のトラックターミナル・コンテナターミナルはそのまま動きます（新しくは建てられません）

### 鉄道（0.7.0 で作り直し）

- **線路は幅2マス**（2×2単位）で、車両（2×4）と駅（4×8）も幅2に合わせています。古いセーブの幅1の線路・列車・駅はそのまま動きます（新しくは建てられません）
- **編成**: 先頭車（機関車）を線路に置き、その後ろの線路にコンテナ車・タンク車・客車を1両ずつ建ててつなぎます（最大8両）。貨物（コンテナ車・タンク車）と旅客（客車）は混ぜられません。客車をつなぐと旅客列車、貨車をつなぐと貨物列車になります
- **双方向に走らせるには、最後尾にも動力車**: 先頭車だけの編成は前にしか進めず、終点で折り返せません。最後尾の後ろの線路に先頭車と同じ動力の機関車を建てると、後ろ向き（外向き）でつながり、終点で折り返して往復できます。最後尾の動力車は列車の画面で外せます
- **動力は3種類**で、同じ線路・車両で使えます

| 先頭車 | 動力 | 特徴 |
|---|---|---|
| 石炭機関車 | 石炭・固形バイオ燃料・石油コークス・木材 | 遅く、引く力が弱い |
| ディーゼル機関車 | 液体燃料（燃料・ターボ燃料・ロケット燃料。パック燃料を手で入れることもできる） | 中くらい |
| 電気機関車 | 電気 | いちばん速く強い。電化線路の上で、電力網につないだ駅から電気が届くときだけ走る。電気を受けている間はパンタグラフが上がって架線に触れる |

- **駅**: どの駅にも電気（5MW）と黄色い燃料口（ベルト=石炭など、パイプ=液体燃料）があり、止まった列車へ自動で給油します
  - **旅客駅**: 乗り降りする駅
  - **貨物駅**: 「積む」ならベルトで届いた品物をコンテナ車のコンテナへ、パイプで届いた液体をタンク車へ詰めます。「降ろす」なら中身をベルト・パイプへ出します
  - **コンテナターミナル**: コンテナごと受け渡す駅。線路と道が一体で、列車とコンテナトラックのあいだでコンテナを載せ替えます。液体は扱いません
- 駅に止まった編成は、駅からはみ出した車両も含めて全部の車両と受け渡しします
- 幅2の線路の角はカーブにならず、直角に曲がります（今後の課題）
- **鉄道信号**（2.9.0）: 線路の横に置くと、隣の線路のマスが区間の境目になります。自動運転の列車は、ほかの列車がいる区間には入らず手前で止まり、別の道で行けるなら迂回します。先の区間に列車がいると赤、空いていると緑に光ります。信号の無い線路は今までどおり列車どうしがすり抜けます

### 農場・牧場と信号回路

地形を変えずに、土台と柵で畑と牧場を組みます。

- **畑**: 種（小麦）・人参・ジャガイモをホットバーで手に持ち、畑土台を選んで使うと蒔けます。食べ物を持っていても、家畜や畑を選んでいるときはそちらに使い、何も選んでいないときだけ食べます。近く（4マス以内）に水の入った水槽土台か水の流れがあるか、スプリンクラーの水が届く畑だと速く育ち、育ちきったら刈って収穫します。肥料で育ちを早められます
- **柵**: 1マスを使うブロックで、隣の柵と自動でつながります。家畜も人も越えられず、水も落とし物も通しません。柵の扉はタップで開け閉めし、開いている間だけ人も家畜も通れます。今ある柵の上に柵の扉を置くと、その1マスが扉に置き換わります（向きは柵の並びに合わせます）。家畜は自分からは出ませんが、プレイヤーが押すと動きます
- **家畜**: 牛・羊は小麦、豚は人参・ジャガイモ、鶏は種を食べ、2頭に食べさせると子どもが生まれます。攻撃で倒すと生肉・革・羊毛・羽根を落とし、ダメージを受けると少し逃げます。鶏は生きている間、卵を産みます
- **加工**: 調理機（焼いた肉・パン・焼きジャガイモ）、堆肥機（作物 → 肥料）、紡績機（羊毛 → 布）
- **信号回路**: 部品は5つだけです
  - **変圧器**: 電力網に電気がある間、強さ15の信号を出します。タップで「入・切・一定間隔」を切り替えます（スイッチと時計を兼ねる）
  - **銅線**: 信号を伝えます。1マスごとに1弱まります
  - **中継器**: 信号を15に戻し、少し遅らせます
  - **投入機**: 信号が入った瞬間に、中の品物を正面に使います（水パック=水を流す、種=植える、肥料=まく、えさ=家畜に食べさせる）
  - **回収口**: 上に流れてきた落とし物を拾ってベルトへ出します（信号が入っている間は止まる）
- **水の流れ**: 投入機に水パックを入れて信号を入れると、平らな土台の上をまっすぐ最大8マス流れ、壁・柵・設備で止まります。流れの上の育った作物は刈られ、落とし物は流れに乗って回収口に集まります
- 工場の設備は信号に反応しません。回路の部品は石英 → シリカ → 水晶振動子 → 半導体の流れで作ります（フェーズ3で解放）

### 液体と燃料

- 水・原油・燃料・ターボ燃料・ロケット燃料は液体です。持ったりベルトに乗せたりはできず、パイプで運びます
- パイプは口が向かい合うものとだけつながります（隣に置いただけではつながりません）。十字分岐、ポンプ（まっすぐなパイプの上に上書き設置）があります
- 発電機は3種類です。**バイオマス発電機**（最大30MW）は木材・バイオマス・固形バイオ燃料をベルトか手で入れます。**石炭発電機**（最大75MW）は石炭・石油コークスをベルトで、水を左の液体口からパイプで受け取り、水が無いと発電しません（最大出力で毎分45m³）。**燃料発電機**（最大150MW）はパイプで燃料を受け取ります
- 燃料を品物にするには充填機で空き容器に詰めて「パック燃料」にします
- 分配器・合流機はまっすぐなベルトの上にも上書き設置できます
- **ベルトの合流は合流機で**（0.7.0）: ベルトの横からベルトを突き当てても流れ込みません。合流機を使ってください。後ろが空いているときの角（カーブ）はそのままつながります。古いセーブで横から合流していた所は、読み込むと合流機に置き換わります
- **上位版への置き換え**: ベルト・パイプ・線路は、上位版（電化線路も）を選んで今のものをなぞると置き換わります。中の品物・液体と向きはそのままで、元の素材は手持ち（いっぱいなら Hub の保管）に戻ります
- 水は2通りで取れます。**揚水ポンプ**は池・湖の水面に置いて水をくみ（中純度で毎分120m³）、**抽出機**は地下水源・原油源など湧き出る源に置いて液体を取り出します（純度で量が変わります）

### ワールド

- ワールドの大きさは **標準**（2048×2048ブロック、1ブロック=1m）・**広大**（5120×5120）・**無限** から選びます（2.9.0。新しく作るときの既定は標準）。見ている所の周りだけを作ります。シードを入れれば同じ地形を作り直せます。前の小さい大きさ（64〜320）のセーブもそのまま開けます
- **時間**: ゲーム内の1時間が現実の60秒（1日=現実24分）。6時に日の出、18時に日の入り。夜も工場が見えるよう明るめにしています
- **町**: 拠点端末を置くと、その周り（半径40マス）が町になります。町に入ると町の曲が流れ、旅客駅があれば「駅のある町」になります。拠点のAIは町の中の施設の種類で性格（生産型・物流型・電力型・農業型・住まい型）が決まります
- **無限ワールド**: 端が無く、どこまでも歩けます。プレイヤーの周りの地形を作り続け、遠くの工場も計算し続けます。重くなる・セーブが大きくなる・端末によっては不安定になるため、作る前に確認画面が出ます。原点から数十km以上離れると表示が少し揺れることがあります
- 地形は台地・丘・山脈・湖とバイオーム5種。右上に今いるバイオームと多く採れる資源を出します
- **0.7.0 の新しい地形**（新しく作るワールド）: 平らで開けた土地が広く、山はまとまった所にだけあります。幅8〜20マスの大きい川と海があり、海辺には原油・石英が出ます（資源ごとに出る場所が決まっています）。水には入って泳いで渡れます（泳ぐ間は遅くなる）。泳ぐときは平泳ぎ、止まると立ち泳ぎ、ダッシュするとクロールになります。古いセーブのワールドは前の地形のままです
- 坂（地形の斜面・斜面土台）は歩いて上れます。坂でない1段の段差はジャンプで上り、2段以上は上れません。車は1段までの段差を上り下りでき、鉄道は1段の差なら自動で斜面レールになります
- 土台は1×1。斜面土台、緩い斜面土台（2×2）、角斜面土台（外角・内角）があります。斜面土台を一直線に敷くと1枚ごとに1段ずつ上がる1本の坂になり、横に並べれば幅の広い坂になります
- 建材は「平面（土台）・斜面・壁」の3種類で、建築メニューでは「土台・壁」タブにまとめています。塗装（舗装・白線など）は「土台の装飾」タブです。壁はマスの縁に立ちます。浅い水の上にも土台を置けます
- 設置の高さは「地面+N」で決め、地形に当たる所は自動で地面の上に乗せます

## 操作

操作はゲーム内の **オプション → 操作の割り当て** で変えられます。下の表は初期の割り当てです。ゲーム内の **オプション → 操作説明** には、変えた後の割り当てが出ます。

### PC（キーボード・マウス）

| 操作 | キー |
|---|---|
| 移動 | W A S D / 矢印キー |
| ダッシュ（押すたびに切り替え、止まると解除） | Shift |
| スライディング | C / 左Ctrl |
| ジャンプ | Space |
| 調べる・採取・実行 | F / 対象をクリック |
| 乗り降り | E |
| リロード（銃） | R |
| 構える（銃・弓、一人称） | 右クリックを押している間 / B で切り替え。構えている間はマウスで視点、左クリックで画面中央の照準へ撃つ |
| 一人称視点 ⇔ 三人称視点 | H / 右上の目のボタン。一人称の間はマウスで見回し（カーソルが外れたら画面をクリック）、画面中央の物を調べる・撃つ |
| ソナー | V |
| 持ち物 | Tab |
| 建築モード | Q |
| 調べる対象（↓）の選択 | クリックで直接選んでそのまま実行 / Z・X（名前の横の ‹ ⇄ › でも）で左右の隣へ切り替え。最初は画面の左端・右端から |
| ホットバー | 1〜9 |
| 攻撃・使う（ホットバーで選んでいる物で変わる） | 左クリック（武器はカーソルで狙う。単発の銃は押したまま方向を決めて離すと発射、連射は押し続ける。食べ物=食べる、種=蒔く。家畜・畑を押せばそちらに使う） |
| カメラ自由回転 | 右ドラッグ / 中ボタンドラッグ（銃・弓を持っている間の右ボタンは構える） |
| カメラ回転（90°） | 画面右上の回転ボタン |
| カメラ距離 | ホイール / + / − |
| 負荷表示 | F3 |
| オプション（設定・操作の割り当て・操作説明・Mod） | Esc |

建築モード中: R 回転 / X 撤去モード / T・G 高さ / V 上下の方式（階段・垂直）/ C ベルトのカーブ（なし・左・右）/ ドラッグでなぞって敷く / Esc 取消・終了

運転中: W・↑ アクセル / S・↓ ブレーキ（止まると後退）/ A D・← → ハンドル / Space 強いブレーキ / F 降りる

作業台: レシピはアイコンの一覧（左上＝1回で作れる個数、右上＝あと何回作れるか）から選びます。製作ボタンを長押しすると押している間だけ作り、短く押すと連続製作のオン・オフを切り替えます

### スマホ

「調べる」と「攻撃・使う」は別のボタンです。画面のタップは対象を選ぶだけで、攻撃や食事には使いません。

| 操作 | タッチ |
|---|---|
| 移動 | 画面左側のどこでも触るとスティック（指を離すと止まる） |
| ダッシュ / スライディング / ジャンプ | 各ボタン |
| 調べる・実行 | 「調べる」ボタン / 対象をタップ |
| 採取 | 鉱石・木の近くで「採掘」「伐採」ボタン / 対象をタップ |
| 乗り降り | 案内ボタン / 降りるボタン |
| リロード | リロードボタン |
| 構える（銃・弓、一人称） | 「構える」ボタンで切り替え。構えている間は画面をなぞって視点、攻撃ボタンで画面中央の照準へ撃つ |
| 一人称視点 ⇔ 三人称視点 | 「視点」ボタン（マップボタンの隣。UI配置で動かせる）。一人称の間は画面をなぞって見回す |
| ソナー | ソナーボタン |
| 調べる対象（↓）の選択 | 対象をタップで直接選んで実行 / 右下のボタンの右上（「調べる」ボタンの上）の十字キー（↑ 一番近い・← → 左右の隣（最初は左端・右端から）・↓ 選ぶのをやめる） |
| 攻撃・使う | 右下の大きいボタン（持っている物で「攻撃」「射撃」「食べる」「蒔く」などに変わる。武器は近くの標的へ自動で狙い、単発の銃は押したまま指をずらして方向を決め、離すと発射） |
| ホットバー | スロットをタップ（携帯食はもう一度タップでも食べる） |
| カメラ | 画面をドラッグで回転（道具や武器を持っていても同じ）、2本指ピンチで距離、右上の回転ボタンで90° |
| 建築 | 建築ボタン。スティックは視点移動だけで、置く場所はタップ・なぞりで決める |
| 運転 | 左下に ← →（ハンドル）、右下にブレーキ・アクセル |
| オプション | 右上の歯車ボタン |
| 縦画面のコンパクトUI | 縦に持つと自動で切り替わります。課題はタップでたたむ、建築メニューは「たたむ」で操作ボタンだけに。オプション →「設定」→「表示」で切れます |
| UI配置の調整 | オプション →「操作設定」→「UI配置を調整する」。操作ボタン・画面の表示（作業・コンパス・ホットバーなど）・パネルやダイアログ・通知の位置と大きさをドラッグで変えられます（縦と横の画面で別々に保存） |

### コントローラー（Xbox 系）

つないだら一度ボタンを押してください。接続中は画面の案内がコントローラーのボタン表示に変わり、画面を触るとスマホの表示に戻ります。

| 場面 | 操作 |
|---|---|
| 探索 | 左スティック 移動 / 右スティック カメラ / A 調べる・採掘・乗る / X ジャンプ / B スライド / Y 建築 |
| 探索 | RT 攻撃・使う（ホットバーで選んでいる物で変わる。単発の銃は押したまま右スティックで方向を決めて離すと発射）/ LT ダッシュ（銃・弓を持っている間は、押している間構える＝一人称。右スティックで視点、RT で照準へ撃つ）/ 左スティック押し込み ソナー / 右スティック押し込み リロード / LB・RB ホットバー / 十字↑↓ ズーム（一番近いときにもう一度↑で一人称視点、一人称視点の↓で三人称に戻る） |
| 調べる対象 | ↓の付いた対象を A で調べる / 十字←→ で左右の隣へ切り替え（最初は左端・右端から。カメラは右スティックで自由に回す） |
| メニュー | ビュー 持ち物 / メニュー(≡) オプション（セーブ・ロード、マップ、クリエイティブもここから） |
| 建築 | 画面中央の照準に置く / A 設置（押したまま動かすとなぞって敷く）/ B 取消・終了 / X 回転 / Y 撤去 |
| 建築 | 十字キー 置く場所を1マスずつ動かす（ベルトの端では青いマスの方へ押すと伸ばす）/ LB・RB 設備（端で隣の分類へ）/ LT・RT 高さ / 右スティック ←→ 回す・↑↓ ズーム / B 青いマスを消す・取消・終了 / 左スティック押し込み 上下の方式 / 右スティック押し込み カーブ（ベルト）/ ビュー 縦スライス |
| 運転 | RT アクセル / LT ブレーキ（止まると後退）/ 左スティック ハンドル / A 強ブレーキ / X・B 降りる / ビュー 積み荷（積み荷の無い乗り物は持ち物） |
| 採掘 | A・X・RT 叩く / B やめる |
| 画面 | 十字・左スティック 選ぶ（選択式・スライダーは左右で変える）/ A 決定 / B 閉じる / LB・RB タブ / 右スティック スクロール。確認画面などパネルの手前に出る画面は、その画面を操作する |
| マップ | 右スティック 動かす / LT・RT 縮尺 / X 真ん中（十字）に目印 |
| UI配置の調整 | LB・RB グループ / 十字←→ 動かすUI・大きさ / 右スティック 選んでいるUIを動かす / B やめる（保存しない） |
| 会話・着陸シーン | A 次へ / B スキップ |

## 設備

大きさは「単純な装置ほど小さい」段（1×1 → 1×2 → 2×3 → 3×3 → 3×4 → 4×5 → 5×5）から選んでいます（0.7.0）。

- 入口は後ろの短い辺、出口は正面の辺にそろえます（横の辺には付けません）。出入口が辺より少ないときは真ん中に寄せます。
- 採掘機・抽出機は2×2の鉱床をまたぐので2×2のまま。保管庫は容量の違いを大きさで見せるので対象外。製錬炉・バイオマス発電機・クラウド搬入出機は2×2、製作機は2×3、石炭発電機は3×4（1.4.1、見た目の大きさに合わせた）。液体タンクは Mk.1=2×2（低いタンク）、Mk.2=2×2、Mk.3=3×3、蓄電池は2×2。
- 作業台はクラフトテーブル・装備製作台・ガンスミス台とも3×2、倉庫と仕分け倉庫は2×3、大型倉庫は3×4、小さい保管庫はチェスト（1×1）です（2.11.0）。
- 古いセーブの設備は新しい大きさで置き直します。周りと重なって置き直せない設備は、素材を手持ち（いっぱいなら Hub の保管）に戻します。

| 設備 | 大きさ | 入口 | 出口 | 主なレシピ |
|---|---|---|---|---|
| 製錬炉 | 2×2 | ベルト1 | ベルト1 | 鉱石1 → インゴット1（2秒） |
| 製作機 | 2×3 | ベルト1 | ベルト1 | 鉄板・ロッド・ネジ・ワイヤー・ケーブル・銅板・空き容器 |
| 組立機 | 2×3 | ベルト2 | ベルト1 | 強化鉄板（鉄板6＋ネジ12、12秒）・ローター・モジュラーフレーム・回路基板 |
| 製造機 | 4×5 | ベルト4 | ベルト1 | コンピューター（回路基板4＋ケーブル8＋プラスチック16、24秒） |
| 混合機 | 4×5 | 液体2・ベルト2 | 液体1・ベルト1 | 希釈燃料（廃重油5＋水10→燃料10）・ターボ燃料（廃重油4＋燃料2＋硫黄3＋石油コークス3→6） |
| 精製機 | 2×3 | 液体1 | 液体1・ベルト1 | プラスチック（原油3→プラスチック2＋廃重油1）・ゴム・燃料・合成樹脂・石油コークス |
| 充填機 | 2×3 | 液体1・ベルト1 | ベルト1 | 水2＋空き容器2 → 水パック2、燃料2＋空き容器2 → パック燃料2（ターボ・ロケットも同様）。燃料が品物になるのはここだけ。パック燃料を液体に戻す「取り出す」レシピもある |
| バイオマス発電機・クラウド搬入出機（旧） | 2×2 | 1 | 1 | |
| クラウド投入口 | 2×3 | ベルト2 | — | ベルトの品物をクラウドへ送る（2.9.0） |
| クラウド管理端末・鉄道信号 | 1×1 | — | — | 2.9.0 |
| 拠点端末 | 5×5 | — | — | 置いた周りが町になる（2.9.0） |
| 石炭発電機 | 3×4 | ベルト1・液体1 | — | 石炭・石油コークス＋水 |
| 燃料発電機 | 3×3 | 液体1 | — | 燃料・ターボ燃料・ロケット燃料・水素 |
| 大気圧縮機 | 2×2 | — | 気体1 | どこにでも置けて、空気を毎分60m³集める |
| 分解機 | 2×3 | 液体1 | 気体2 | 空気4 → 窒素3＋酸素1、水2 → 水素4＋酸素2（2秒）。出口が2つあり、どちらかが詰まると止まる |
| 合成機 | 2×3 | 気体2 | 気体1 | 窒素2＋水素6 → アンモニア4（2秒） |
| 調理機 | 2×3 | ベルト2 | ベルト1 | 生肉 → 焼いた肉、小麦3 → パン、ジャガイモ → 焼きジャガイモ |
| 堆肥機・紡績機 | 1×1 | ベルト1 | ベルト1 | 作物 → 肥料、羊毛 → 布 |

- 材料が2種以上のレシピは、すべての材料が揃うと動く。どの入口からどの材料を入れてもよい（材料ごとに置き場がある）。
- 燃料・ターボ燃料・ロケット燃料は液体。混合機のターボ燃料は燃料をパイプで入れる。品物にするには充填機で空き容器に詰めて「パック燃料」にする。
- 充填機は液体を出さないので、パックから液体に戻すレシピはない。
- 組立機はフェーズ1、製造機・混合機はフェーズ3で解放。
- 気体（空気・窒素・酸素・水素・アンモニア）は液体と同じパイプで運ぶ。1本のパイプに違う気体・液体は混ぜられない。持ち運び・納品には充填機で空きボンベ（製作機で鋼管1から）に詰める（気体4＋空きボンベ1 → ボンベ1）。ボンベから気体に戻すレシピもある。
- 気体の使い道: 窒素と水素は合成機でアンモニアに。アンモニア2＋石灰石1は混合機で肥料2になる（化学肥料）。酸素3＋鉄鉱石3＋石炭1は混合機で鋼鉄インゴット3になる（酸素製鋼、石炭が少なくて済む）。水素は燃料発電機で燃やせ、水素ボンベはトラックなどの燃料になる。

- 設備の正面の角の状態ランプ: 緑=動作中、橙=待ち、赤=停止（電気が来ない・出口が満杯・燃料切れ）
- 出入口の色: ベルトの搬入口=青緑、搬出口=橙、液体口=水色、燃料専用口=黄黒の縞、乗り物の出入口=紫の矢印
- **コンベアリフト Mk.1〜Mk.5**: ベルトを上下に運ぶ塔です。速さは同じ Mk のベルトと同じ（毎分60/120/270/480/780個）。置くときは1回目に底（入口）の場所と高さ、2回目に上（出口）の高さを決めます（上より底を高くすれば下りのリフト）。ベルトを垂直式で引いたときの上下の部分もリフトになります
- 燃料の効率: 木材100MJ → バイオマス180MJ → 固形バイオ燃料450MJ

## セーブ

- ブラウザ内に自動保存します（間隔は1〜30分から選べます）。JSON での書き出し・読み込みもできます。「貼り付けて読み込み」でクリップボードのセーブを直接読み込めます
- **QRコードで転送**: セーブ画面からセーブデータを複数のQRコードに分けて表示し、別の端末のカメラ・写真で読み取って引き継げます
- 設定（カメラ感度・反転・音量・負荷表示・UI配置・操作の割り当て）はオプション画面にあり、ブラウザに保存されます

## クリエイティブモード（動作確認用）

右上の「クリエイティブ」で切り替えます。全設備の解放、建設コスト不要、作業台の即完成、全アイテムの追加、Hub 課題の即完了ができます。設備の生産は通常どおり材料を使います。

## Mod（仮の方式）

オプション → Mod から、JSON の Mod を追加・有効化・削除できます（ブラウザ内に保存し、再読み込みで反映）。アイテム・レシピ・設備・フェーズを足せます。ID の衝突、依存関係と読み込み順、セーブとの互換性をチェックします。「サンプルを表示」で合金プレスを足す例を試せます。

```json
{ "format": "factory-prototype-mod", "id": "my_mod", "name": "表示名", "version": "1.0.0",
  "dependencies": [], "loadAfter": [],
  "items": [], "recipes": [], "buildings": [], "phases": [] }
```

## フォルダ構成

```
index.html            画面の骨組み
sw.js                 オフライン用のサービスワーカー（tools/make-sw.py が生成）
vendor/               同梱ライブラリ（Babylon.js）とフォント
manifest.webmanifest  ホーム画面に追加したときの設定
icons/                サイトのアイコン
images/               持ち物画面のキャラクター全身イラスト・タイトル画面の背景・共有用のカード画像（ogp.jpg）
assets/               主人公の3Dモデル（hero.glb と、それをJSにした heroGlbData.js）、家畜のモデル（animals/animalGlbData.js）
sounds/               効果音（下のクレジット）
styles/               UI の見た目（game.css、スマホ用 mobile-hud.css、詰めた表示の上書き compact.css）
data/                 ゲームの中身（JSON）
  items/                アイテム
  buildings/            設備（大きさ・コスト・速度・電力）
  recipes/              レシピ
  hub/                  チュートリアルの課題・シャトル
  phases/               フェーズ（納品と解放）
  world/                バイオーム
  systems/config.json   数値の設定（仮値の置き場）
src/
  main.js               組み立てとメインループ
  core/                 データ読み込み・固定Tick(60TPS)・乱数・ノイズ・音・負荷監視・Mod
  world/                建築グリッド・ワールド生成・斜面
  render/               描画（設備・アイテム・乗り物・地形・主人公）
  input/                キーボード・マウス・タッチ・コントローラー
  entities/             プレイヤー
  systems/              生産・電力・ベルト・液体・乗り物・Hub・戦闘・セーブ・設定など
  ui/                   タイトル画面・HUD・パネル・アイコン・QR転送
  lib/                  QRコードの生成・読み取り（qrcode.js、jsQR）
tools/                主人公モデルの確認用ページ、sw.js の生成（make-sw.py）
tests/ui-ops.js       UI 操作の確認（Playwright）
DESIGN.md             UI のデザインルール（色・文字・形・動き）
changelog/            更新履歴（1 版 1 ファイル、例: changelog/2.13.2.md）
```

ゲームの処理（`systems/`・`entities/`・`world/`）は固定60TPSで進み、描画（`render/`）は状態を読むだけです。画面外の設備も毎Tick動きます。

## 数値について

仕様で決まっていない数値は仮値で、すべて `data/` の JSON（主に `data/systems/config.json`）にまとめ、各ファイルの `_comment` に仮値と書いています。

## UI のデザイン

色・文字・形・動きのルールは [`DESIGN.md`](DESIGN.md) にあります。配色は Adobe Leonardo でコントラスト比から決めています。アイコンは **Lucide**（https://lucide.dev ・ ISC License）の必要な形だけを `src/ui/icons.js` に埋め込んでいます。

## クレジット

このゲームで使っている外部の素材・ソフトウェアと、その著作権者・ライセンスです。ライセンス本文は [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) にあります。

### 効果音

効果音は **Sonniss #GameAudioGDC 2026**（https://sonniss.com/gameaudiogdc ）と **効果音ラボ**（https://soundeffect-lab.info/ ）の素材です。`sounds/` には短く切り出したものを入れています。場所から鳴る音はゲームが左右に振るのでモノラル、UI・警報・打ち上げ・風はステレオのままです。

#### Sonniss #GameAudioGDC 2026（`sounds/sn-*`）

- ライセンス: Sonniss #GameAudioGDC Bundle Licensing Agreement（商用・非商用のゲームに組み込んで使える、クレジット不要。このゲームでは全素材を載せています）
- 守ること: 音をそのままの形で売らない・再配布しない。原作者を名乗らない。AI の学習に使わない

| ゲーム内のファイル | 元の素材（制作者 / ライブラリ） | 使う場面 |
|---|---|---|
| sn-ui-click | UIClick_UI Button Analog Vintage Double Click（Epic Stock Media / Board Game） | ボタン |
| sn-ui-open / sn-ui-close | Action Inventory Open Flip Cloth Canvas Bag（Epic Stock Media / Fantasy Game 2）、Interface Percussion Snap（Cinematic Sound Design / Interface & Infographics） | 画面を開く・閉じる |
| sn-ui-select / sn-ui-success / sn-ui-error / sn-ui-warn | Interface Pop High Short、Interface Accept Glassy Snap、Interface Deny Low Fat Dark、Deny Muted（Cinematic Sound Design） | 選択、完了、エラー、注意 |
| sn-ui-rotate / sn-ui-mode | Mode Select Wheel、Power Button（Sonic Bat / Vintage Radio） | 建築の回転、撤去モードなどの切り替え |
| sn-ui-build / sn-ui-marker / sn-ui-save / sn-ui-comms | Accept Boing Crunch、Button Arp Twinkle、Interface Plucks Happy、Interface Sci-Fi Ping Down（Cinematic Sound Design） | 建築メニュー、目印を置く、自動保存、Logi の通信 |
| sn-task-done / sn-hub-ready / sn-celebrate / sn-welcome | Power Up Bright Positive Successful（Epic Stock Media / Anime Game）、Kalimba 3 Up（CB Sounddesign / Applicable Sounds）、Cofetti Whoosh Pluck Spill、Game Entry Happy Short（Cinematic Sound Design） | 課題の完了、納品がそろった・家畜が生まれた、軌道エレベーターの出荷、着陸が終わった |
| sn-shop-buy / sn-tickets | Ting Coins、Foley Coin Flip Single Fast（Cinematic Sound Design） | ショップで交換、チケットをもらう |
| sn-glitch | Designed Glitch Corrupted Data Error（The Noisery / Rich Glitch） | 負荷が高すぎて一時停止 |
| sn-alarm / sn-hub-alarm | Effective Trailer Alarms Vol. 2（Federico Soler） QuarterNotes_013 / HalfNotes_003 | 電力不足・緊急停止、打ち上げの警報 |
| sn-launch / sn-boom-liftoff / sn-boom-touchdown | AEROJet Blast Off Clean（344 Audio / Air Designed）、Effective Trailer Booms Vol. 2 _011 / _075（Federico Soler） | ロケットの打ち上げ・轟音、着地 |
| sn-crane / sn-hub-lock | Crane Onboard Ride Squeaks Motors（Victor Ermakov / Industrial Ambiences）、Click Deep Mechanism Latch（Epic Stock Media / HD Lock And Mechanism） | 打ち上げ前の搬入、ロック |
| sn-door-open / sn-door-close | StairWellDoor01（InMotionAudio / USA Hotel） | 扉・着陸船のハッチ・Hub の扉 |
| sn-container-open / sn-container | Suitcase Opening and Closing（344 Audio / Antique Luggage） | 収納を開ける、コンテナの受け渡し |
| sn-craft / sn-pickup / sn-machine-start | Mechanism Counting Machine（Epic Stock Media / HD Lock And Mechanism）、Game Play Piece Action（Epic Stock Media / Board Game）、Tower Deploy Hitech Robot Motor（Epic Stock Media / Tower Defense Game） | 手作りの完成、アイテムを拾う、設備が動き出す |
| sn-place-heavy / sn-remove / sn-target-down | Metal Hit Thud Thump Low Ring（The Noisery / Moaning Metal）、CaseDown_Concrete12（InMotionAudio / Instrument Case）、Metal Old File Impact（Epic Stock Media / HD Game Materials） | 大きい設備を置く、壊す、標的を倒す |
| sn-switch / sn-wire / sn-power-up / sn-power-down | USA LightSwitch On05（InMotionAudio / USA Hotel）、ArcDesign15・ArcPowerUpDesign04（InMotionAudio / Arc）、Impact Electric Tonal Deep（Epic Stock Media / Elemental Mutation） | 変圧器などの切り替え、電線をつなぐ、電力が戻る・落ちる |
| sn-car-door-open / sn-car-door / sn-car-gear / sn-car-brake / sn-car-skid | Car Door Open and Close、Gas and Brakes Pedals、Tire Skids on Gravel（SoundBits / Cars - Mad Mustang Mercury） | 乗り降り、前進⇔後退、止まる瞬間、急ブレーキ |
| sn-car-key | Kawasaki Ninja ZX 10R Keys In Out（SoundBits / Motorcycles - Kawasaki） | エンジンをかける前 |
| sn-train-pass / sn-truck-pass | Pass By Train 41、Freight Truck Pass By 22（SoundBits / Pass-By - Trains, Trucks & Cars 2） | 列車・トラックが近くを通り過ぎる |
| sn-explosion / sn-hit | Explosion Small Blast、Combat Punch Impact（Epic Stock Media / Anime Game） | 起爆装置の爆発、攻撃が当たった |
| sn-swing-sword / sn-slash-sword | SWING SCRAPE、METAL SWING HIT（David Dumais Audio / Melee Weapons 2） | 剣を振る・当たる |
| sn-spear1 / sn-spear2 | Spear And Stick Impact（344 Audio / Historical Weapons Vol. 2） | 槍が当たった |
| sn-arrow-hit / sn-whip | Arrow Hit Rattle（Cinematic Sound Design / Cartoon Bloopers）、WHIP Snap Crack（David Dumais Audio） | 矢が当たる、弓を放つ・パラシュート・釣り竿を振る |
| sn-strap / sn-attach | VelcroRip29（InMotionAudio / Velcro）、Climbing Gear Carabiner（344 Audio / Climbing Gear Foley） | 装備を付け外し、銃のアタッチメント |
| sn-water-drop / sn-water-deep | Water Liquid Impact Bubble（344 Audio / Elemental Palette）、Impact Water Deep Submerge（Epic Stock Media / Elemental Mutation） | 浮きが落ちる・魚が掛かる、深い水 |
| sn-loop-production / sn-loop-generator / sn-loop-electric / sn-loop-fire | Factory Loop Heavy Machinery（Epic Stock Media / Strange Game Ambient Loops 3）、Rhythmic Electric Fridge Hum（Jake Fielding / Fridge Hums Vol.2）、Buzz27（InMotionAudio / Arc）、Loop Elements Fire Crackling（Epic Stock Media / Synthesized Nature） | 動いている製作機など、発電機、間欠泉発電所、製錬炉・鋳造炉・調理機・燃やす発電機 |
| sn-loop-truck / sn-loop-wind | Diesel Engine Boat Idle（Epic Stock Media / Public Spaces - Transportation）、Loop Weather Wind Whipping（Epic Stock Media / Synthesized Nature） | 走っているトラック、山岳の風 |

#### 効果音ラボ

- 利用規約: https://soundeffect-lab.info/agreement/ （商用・ゲームへの組み込みは無料、クレジット表記は任意。このゲームでは全素材を載せています）
- 守ること: 音のファイルだけを取り出して再配布しない。直リンクしない。AI の学習に使わない。Content ID などに登録しない。声素材は声優の尊厳を傷つける使い方をしない

| ゲーム内のファイル | 元の素材（効果音ラボ） | 使う場面 |
|---|---|---|
| pick1 / pick2 | ツルハシで掘る1・3（pick-axe1, pick-axe3） | 採掘（鉱石・岩） |
| axe1 / axe2 | 斧で攻撃（blow5）、壁を叩く（wall-hit1） | 採掘（木） |
| swing | 剣の素振り2（sword-gesture2） | 採掘を外したとき |
| place1 / place2 | レンガ（brick1）、レバー（lever1） | 建てる |
| step-soil1〜4 / step-metal1〜4 | 土の上を歩く（walk-soil1）、アスファルトの上を歩く（walk-asphalt1）から1歩ずつ切り出し | 足音（地面／土台） |
| jump1 / jump2 / land | 衣擦れ（rubbing-clothes-kick2, rubbing-clothes-punch2）に鎧の金具の音（armor-work-1）を小さく重ね、高音を落としたもの。着地（landing1） | ジャンプ・着地 |
| ui-hover | cursor4 | カーソル |
| sonar / sonar-done | ソナー（finder1）、ホログラム表示（data-display4） | ソナー調査・完了 |
| chainsaw-start / chainsaw-loop.wav / chainsaw-bite / chainsaw-stop | チェーンソーの起動（chainsaw-start-up1）、チェーンソーで木を切る2（chainsaw-cut2）のループ、チェーンソーで松の木を切断（chainsaw-cut1）の切り抜ける部分、ループを遅くしたもの | チェーンソー |
| machine-loop | 工業地帯（industrialzone1） | 遠くの工場のざわめき |
| truck-start / truck-loop / truck-stop | エンジン始動（car-engine1）、車内（car-interior1）、エンジン停止（car-engine-stop2） | 車両の始動・運転中の走行音・停止 |
| train-horn / train-brake / train-door / train-start / train-loop / train-steam | 電車の警笛2、ブレーキ、ドア、発車・外から、走行、プシューッ | 列車 |
| loop-miner / loop-fluid / loop-belt / loop-waves | 洗濯機の運転（低めに再生）、水中、エスカレーター、海岸1をループに加工 | 採掘機、揚水機・油井・ポンプ、ベルト、沖の波 |
| tree-fall / refuel | 木材が落ちる破壊音（wall-destruction1）、水の流れ（water-flow1） | 木を取り尽くした、給油 |
| sword-gesture3 / knife-slash-1 | 剣の素振り3、ナイフで切る | 短剣を振る・当たる |
| sniperrifle--firing1 / sniperrifle-boltaction1 / machinegun-magazine-remove1 / machinegun-magazine-set1 / machinegun-slide1 / handgun-out-bullets1 | 狙撃銃発射・ボルトアクション、サブマシンガンの弾倉を外す・セット・ボルトリリース、拳銃の弾切れ | 銃 |
| rifle-loop.wav | サブマシンガン発射1（machinegun-firing1）の連射部分をループにしたもの | アサルトライフルを撃っている間 |
| shotgun-fire / shotgun-pump / shell-load / clip-load | ショットガン発射・ポンプアクション、弾倉に弾を込める（bullet-put1）の切り出し | ショットガン・リロード |
| charge-set / ricochet | 効果音ラボの素材（元の素材名は記録が残っていません）、跳弾（bullets-bounce1） | 爆薬を置く、外れた弾が跳ねる |
| hurt / hurt-fall | 服越しに殴る（punch-light2、高音を落とす）、倒れる（real-down1） | ダメージ、落下ダメージ |
| car-engine-start / car-idle-loop / car-bump / reverse-beep | エンジン始動・車内（car-engine2 の頭）、アイドリング（car-idling1）、ガン（machine-hit2）、心電図の「ピッ」1回 | エンジン、停車中、衝突、後退ブザー |
| voice-*（17個） | 声素材「ゲームの戦闘」の **僧侶見習いの女の子**（CV: 藤堂れんげ） | 主人公の声。**2026-12-03 から一旦止めている**（audio.js の VOICE_ENABLED = false） |

### BGM

BGM はすべて **PeriTune**（https://peritune.com/ ）の曲です（CC BY 4.0、`music/` にビットレートを下げて入れています）。

| ファイル | 曲名 | 流れる場所 |
|---|---|---|
| prairie | Prairie | 草原・台地・丘陵 |
| desert2 / desert3 | Desert2 / Desert3 | 荒地・間欠泉 |
| sketch_forest / forest_sage | Sketch_Forest / Forest_Sage | 森林・疎林 |
| limpid_water | Limpid_Water | 湿地 |
| deep_sea | Deep_Sea | 浅瀬 |
| sea_breeze | Sea_Breeze | 海辺 |
| pastorale3 | Pastorale3 | 草原系の町 |
| resort | Resort | 海辺の町 |
| realm_daytime / realm_nighttime | Realm_Daytime / Realm_Nighttime | 旅客駅のある町（昼 / 夜） |

山岳では風の音（Sonniss の Loop Weather Wind Whipping）、沖では波の音（効果音ラボ「海岸1」をループに加工）だけが鳴ります。守ること: Content ID に登録しない。曲のファイルだけを取り出して再配布しない。

### 声

主人公の声は、声素材「ゲームの戦闘」の **僧侶見習いの女の子**（CV: **藤堂れんげ**）を使っています（`sounds/voice-*`）。いまは一旦鳴らさない設定です（`src/core/audio.js` の `VOICE_ENABLED = false`）。

### フォント

`vendor/fonts/` に同梱しています（npm の `@fontsource-variable/m-plus-1` 5.3.1・`@fontsource/share-tech-mono` 5.3.0 の woff2。ライセンス本文は各フォルダの OFL.txt）。

| フォント | 著作権者 | ライセンス |
|---|---|---|
| M PLUS 1 | Copyright 2021 The M+ FONTS Project Authors（https://github.com/coz-m/MPLUS_FONTS ） | SIL Open Font License 1.1 |
| Share Tech Mono | Copyright (c) 2012, Carrois Type Design, Ralph du Carrois（Reserved Font Name 'Share'） | SIL Open Font License 1.1 |

### ライブラリ

| ライブラリ | 用途 | 著作権者 | ライセンス | 入れ方 |
|---|---|---|---|---|
| Babylon.js 8.40.0（https://www.babylonjs.com/ ） | 3D描画 | Copyright 2023 The Babylon.js team | Apache License 2.0 | `vendor/babylonjs/` に同梱 |
| babylonjs-loaders 8.40.0 | 主人公の GLB の読み込み | Copyright 2023 The Babylon.js team | Apache License 2.0 | `vendor/babylonjs/` に同梱 |
| jsQR 1.4.0（https://github.com/cozmo/jsQR ） | セーブ転送の QR コード読み取り | Copyright (c) Cosmo Wolfe | Apache License 2.0 | `src/lib/jsqr.min.js`（改変なし） |
| qrcode-generator 1.4.4（https://github.com/kazuhikoarase/qrcode-generator ） | セーブ転送の QR コード表示 | Copyright (c) 2009 Kazuhiko Arase | MIT License | `src/lib/qrcode.min.js`（改変なし） |

「QRコード」は株式会社デンソーウェーブの登録商標です。

### アイコン

| 素材 | 著作権者 | ライセンス | 入れ方 |
|---|---|---|---|
| Lucide（lucide-static 1.81.0、https://lucide.dev ） | Copyright (c) Lucide Icons and Contributors | ISC License | `src/ui/icons.js` に必要な形だけ埋め込み |
| うち Feather 由来のアイコン（crosshair・target・corner-up-left・corner-up-right など） | Copyright (c) 2013-present Cole Bemis | MIT License | 同上 |

### モーションキャプチャ

主人公（`assets/hero.glb`）の歩き・走り・待機・採掘・伐採・空中・着地の動きは、CMU Graphics Lab Motion Capture Database のデータを主人公の骨格に移し替えて作っています（クリップ 35_01・09_11・82_08・80_71・124_07・75_01・16_01。元データは同梱していません）。

> The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

### キャラクター・画像

- 主人公のデザイン、持ち物画面の全身画像とタイトル画面の背景イラスト（`images/`）、サイトアイコン（`icons/`）の元のイラストは、このゲームの作者が用意したオリジナルです
- 主人公の3Dモデル・アイテムや設備の3Dモデルはこのゲームのために作ったものです（主人公は Blender で制作、ほかは Babylon.js のコードで生成）。家畜と銃は下の「3Dモデル（家畜）」「3Dモデル（銃）」の素材です

### 3Dモデル（家畜）

牛・羊・豚・鶏のモデルは Poly Pizza（https://poly.pizza/ ）で公開されているものを使っています（`assets/animals/animalGlbData.js` に GLB をデータURLにして同梱。使う動きだけ残し、大きさ・向き・材質をゲームに合わせています）。

| 家畜 | モデル | 作者 | ライセンス |
| --- | --- | --- | --- |
| 牛 | [Cow](https://poly.pizza/m/5XSc2Fka3F) | Quaternius（https://quaternius.com/ ） | CC0 1.0（パブリックドメイン） |
| 羊 | [Sheep](https://poly.pizza/m/C39AUXUUes) | Quaternius | CC0 1.0（パブリックドメイン） |
| 豚 | [Pig](https://poly.pizza/m/TNvG3QUFlp) | Quaternius | CC0 1.0（パブリックドメイン） |
| 鶏 | [Chicken](https://poly.pizza/m/1YE8U35HXsI) | jeremy | CC-BY 3.0（https://creativecommons.org/licenses/by/3.0/ ） |

- Chicken by jeremy [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/1YE8U35HXsI ）。動きは付いていないので、歩く・つつく動きはゲーム側で付けています
- 牛は元の動き（待機・歩き・走り）を使い、羊・豚は待機の動きに、脚と首の骨をゲーム側で動かして歩き・草を食べる動きを付けています

### 3Dモデル（銃）

銃のモデルは Poly Pizza（https://poly.pizza/ ）で公開されているものを使っています（`assets/guns/gunGlbData.js` に GLB をデータURLにして同梱。面を減らし、大きさ・向き・材質をゲームに合わせ、同じ形を色違いで使い回している物もあります）。マガジンなどの動きはゲーム側で付けています。

| ゲームの銃 | モデル | 作者 | ライセンス |
| --- | --- | --- | --- |
| M38 | [Assault Rifle](https://poly.pizza/m/Bgvuu4CUMV) | Quaternius | CC0 1.0（パブリックドメイン） |
| AK-214・Ak 6D | [AKM](https://poly.pizza/m/ZBBoDqAn0A) | J-Toastie | CC-BY 3.0 |
| SCR-17 | [Scar-H](https://poly.pizza/m/9A4jh0k82NZ) | Kristian M | CC-BY 3.0 |
| MP-46 | [MPX](https://poly.pizza/m/p7sAqeuUWR) | austincford | CC-BY 3.0 |
| Mk 22 EBR・SVD-T | [MK14](https://poly.pizza/m/lNGPW2NGPZ) | austincford | CC-BY 3.0 |
| SV-96 | [Kar98k](https://poly.pizza/m/ntijptIGIw) | AdamKokrito | CC-BY 3.0 |
| M2018 ESR | [Sniper Rifle](https://poly.pizza/m/ASOMZIErq3) | Quaternius | CC0 1.0（パブリックドメイン） |
| RSR-1 | [Precision Rifle Chassis](https://poly.pizza/m/XAhFlZjqoy) | austincford | CC-BY 3.0 |
| M37A1 | [Mossberg 590A1](https://poly.pizza/m/eAh1oHY32T) | J-Toastie | CC-BY 3.0 |
| M1018 | [Spas12 shotgun](https://poly.pizza/m/nG2RqClIj2) | AdamKokrito | CC-BY 3.0 |
| SS-12 | [Double Barrel Shotgun](https://poly.pizza/m/Emvvx56omx) | J-Toastie | CC-BY 3.0 |
| P16 | [9mm Pistol](https://poly.pizza/m/BoZWhFdsj4) | Quaternius | CC-BY 3.0 |
| M1911A3 | [Rigged Desert Eagle](https://poly.pizza/m/e9k4dwOzCX) | PuKkBuMXDD | CC-BY 3.0 |
| MR-44 | [Revolver](https://poly.pizza/m/9C26wSpMS0) | Quaternius | CC0 1.0（パブリックドメイン） |

CC-BY 3.0（https://creativecommons.org/licenses/by/3.0/ ）のモデルの表記:

- AKM by J-Toastie [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/ZBBoDqAn0A ）
- Scar-H by Kristian M [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/9A4jh0k82NZ ）
- MPX by austincford [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/p7sAqeuUWR ）
- MK14 by austincford [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/lNGPW2NGPZ ）
- Kar98k by AdamKokrito [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/ntijptIGIw ）
- Precision Rifle Chassis by austincford [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/XAhFlZjqoy ）
- Mossberg 590A1 by J-Toastie [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/eAh1oHY32T ）
- Spas12 shotgun by AdamKokrito [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/nG2RqClIj2 ）
- Double Barrel Shotgun by J-Toastie [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/Emvvx56omx ）
- 9mm Pistol by Quaternius [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/BoZWhFdsj4 ）
- Rigged Desert Eagle by PuKkBuMXDD [CC-BY 3.0] via Poly Pizza（https://poly.pizza/m/e9k4dwOzCX ）

- サイトを覗いたときの絵（`sights/`）はこのゲームの作者が用意したオリジナルです

### 3Dモデル（自然物・道具・食べ物・乗り物）

木・岩・草・花、剣などの道具、食べ物、トラック、落とし物ボックスのモデルは Free Game 3D Assets（https://3d.freegameui.net/ ）で公開されているものを使っています。すべて CC0 1.0（パブリックドメイン）です。`tools/site-models/` の変換スクリプトで、テクスチャの色を頂点色に焼き込み（葉・草の切り抜きだけ小さな画像に残す）、面を減らし、大きさ・向きをゲームに合わせて `assets/site/*.js` に同梱しています。

| ゲーム内 | 素材（キットの中の使った部品） |
|---|---|
| 木（針葉樹2種・広葉樹2種） | [nature-tree-conifer-kit](https://3d.freegameui.net/models/nature-tree-conifer-kit)（CSP・CFI）、[nature-tree-broadleaf-kit](https://3d.freegameui.net/models/nature-tree-broadleaf-kit)（TBI・TBE） |
| 岩（3種） | [nature-giant-boulder-kit](https://3d.freegameui.net/models/nature-giant-boulder-kit)（Erratic・Split・TorRidge） |
| 草（2種） | [nature-terrain-grass-detail-kit](https://3d.freegameui.net/models/nature-terrain-grass-detail-kit)（Weed・SeedGrass） |
| 花（3種） | [nature-flower-kit](https://3d.freegameui.net/models/nature-flower-kit)（Daisy・Tulip・Coneflower） |
| 剣・短剣・斧・槍 | [fantasy-sword-one-handed-kit](https://3d.freegameui.net/models/fantasy-sword-one-handed-kit)、[fantasy-dagger-kit](https://3d.freegameui.net/models/fantasy-dagger-kit)、[fantasy-axe-kit](https://3d.freegameui.net/models/fantasy-axe-kit)、[fantasy-spear-polearm-kit](https://3d.freegameui.net/models/fantasy-spear-polearm-kit) |
| 弓・矢 | [fantasy-bow-kit](https://3d.freegameui.net/models/fantasy-bow-kit)、[fantasy-arrow-quiver-kit](https://3d.freegameui.net/models/fantasy-arrow-quiver-kit) |
| パン・生肉・焼いた肉・魚・人参 | [food-bread-kit](https://3d.freegameui.net/models/food-bread-kit)、[food-meat-kit](https://3d.freegameui.net/models/food-meat-kit)、[food-fish-kit](https://3d.freegameui.net/models/food-fish-kit)、[food-vegetable-kit](https://3d.freegameui.net/models/food-vegetable-kit) |
| バッグ | [accessory-body-bag-kit](https://3d.freegameui.net/models/accessory-body-bag-kit) |
| オブジェクトスキャナー | [sf-handheld-gadget-kit](https://3d.freegameui.net/models/sf-handheld-gadget-kit) |
| トラック・コンテナトラック | [town-flatbed-truck-kit](https://3d.freegameui.net/models/town-flatbed-truck-kit) |
| 落とし物ボックス | [sf-cargo-container-kit](https://3d.freegameui.net/models/sf-cargo-container-kit) |

### 制作に使ったツール

成果物に権利表記の義務はありませんが、記録として載せます。

- Blender（主人公のモデル・骨格・動き）
- Adobe Leonardo（UI の配色をコントラスト比から決める）
- Playwright（画面の動作確認）

### ライセンス本文

上の各ライセンスが求める著作権表示と許諾文の全文は [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) にまとめています。

## 更新履歴

版ごとの変更点は [`changelog/`](changelog/) フォルダに 1 版 1 ファイル（例: [`changelog/2.13.2.md`](changelog/2.13.2.md)）で入れています。

## 今後の予定

Hub へベルトで流し込む自動納品は入れません（納品は「納品」から手で倉庫へ入れます）。

### レシピ・アイテム

- 原子力や放射線要素

### 物流

- 液体の細かな圧力計算

### 探索

- 敵、植物、毒
- 敵や環境に対応できる装備
- 敵や植物、その他、研究をすすめるアイテム研究そのもの実装（研究所）
- ハードドライブ、代替レシピ
- 放射能、一酸化炭素・二酸化炭素・オゾンなど残りの気体

### 輸送・移動

- 人が直接高速で移動する要素（ハイパーチューブ）
- ドローン
- 鉄道の細かな運行制御（信号は2.9.0で入れた閉塞方式のみ）

### その他

- 看板
- JavaScript での Mod 拡張。
