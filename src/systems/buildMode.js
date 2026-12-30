/**
 * buildMode.js
 * 建築モード（仕様7-1・7-2）。トップダウン視点で設備の配置・回転・撤去・接続を行う。
 *
 * PC:   マウス移動でプレビュー、左クリックで設置、R で回転、X で撤去モード、右クリックで撤去
 *       WASD でカメラ移動、ホイールでズーム、B / Esc で終了
 *       T / G で設置する高さを上げ下げ、V で上下の方式（階段式／垂直式）を切り替え
 * スマホ: タップした位置にプレビュー → 「設置する」ボタンで確定（誤設置を防ぐ）
 *        仮想ジョイスティックはカメラ移動だけ。設置先は動かさない（タップ・なぞりで決める。2026-12-02 ユーザー指定）
 *        建築中は左側の「移動ゾーン」（浮動スティック）を止め、画面のどこでもタップ・なぞりで置けるようにする
 *
 * ベルトのカーブ（2026-12-02 ユーザー指定）: 「カーブ」ボタン（PC は C）で なし → 左 → 右 を切り替える。
 *   カーブ中は1マスのベルトを角（shape.curve = 1 左折 / 2 右折）として置き、なぞり・L字の曲がり角も必ずカーブにする。
 *   角のベルトは側面の1か所からだけ受け取る（つながりで自動的に曲がるカーブとは別に、向きが固定される）
 *
 * ベルト・パイプなど（placement: "line"）は2点を指定して引く:
 *   1回目で始点、2回目で終点。L字に曲がる経路を自動で作る。
 *   始点と終点の高さが違うときは、階段式（3ブロックで1段）か垂直式（リフト）で上下する（仕様3-4）。
 *
 * スナップ（仕様7-2: グリッド・ライン・ポート・オブジェクトを区別する）:
 *   グリッド … 常にセル単位
 *   ポート   … パイプの始点・終点を設備の液体口の近くに置くと、その正面に吸着する（ベルトは吸着しない：2026-12-02 ユーザー指定）
 *   ライン   … 設備を置くとき、近くのベルトの端に搬入出口がそろう位置に吸着する
 *   オブジェクト … 採掘機は近くの鉱床に吸着する
 */
import { RoofSystem } from './walls.js';
import { rotatedSize } from '../world/buildGrid.js';
import { GIANT_HUB_ID } from './giantHub.js';
import { slopeHeight, foundationSlopeCode } from '../world/slopeShape.js';
import { DIRS, dirBetween, opposite, turn } from '../world/directions.js';
import { levelGapText } from './conveyor.js';
import { itemEnds, exitTargetCell, localToWorldCell, portOutsideCell, worldPorts, buildingCells } from './shapes.js';
import { connectorPoint, isHoseSourceDef, isLineAnchorDef, lineMaxLength, wireLength } from './power.js';
import { collectPipeNetwork, findEndConnection, continueFromPipe } from './pipeLinks.js';
import { guideText } from '../ui/inputGuide.js';

/** 青い候補マスの案内（inputGuide.js の書式） */
/** 銅線をなぞる始点・終点にできる信号の部品 */
const SIGNAL_PART_KINDS = new Set(['transformer', 'repeater', 'dispenser', 'collector']);
const EXTEND_HINT = '<kb>青いマスをクリックすると</kb><touch>青いマスをタップすると</touch><pad>[DPAD]で青いマスの方へ押すと</pad>、その方向へ伸ばせます';

/** 建築メニューの分類（表示順） */
export const BUILD_CATEGORIES = [
  { id: 'production', name: '生産' },
  { id: 'logistics', name: '物流' },
  { id: 'power', name: '電力' },
  { id: 'storage', name: '倉庫' },
  { id: 'fluid', name: '液体' },
  { id: 'transport', name: '車両・鉄道' },
  // 2026-12-05 ユーザー「土台・坂・壁は同じタブ、むしろ土台装飾を別タブで」
  { id: 'structure', name: '土台・壁' },
  { id: 'decor', name: '土台の装飾' },
  { id: 'farm', name: '農場' },
  { id: 'circuit', name: '回路' },
  { id: 'special', name: 'Hub・特殊' },
];

/**
 * 建築メニューの各分類の中の小分類（2.38.0 で細分化、#742）。並び順はこの順。
 * kinds は設備の kind、ids は同じ kind の中で分けたい設備（ids を先に見る）。
 * どこにも入らない設備（Mod など）は「その他」として最後にまとめる。
 */
export const BUILD_GROUPS = [
  { id: 'mine', name: '採掘', kinds: ['miner'] },
  { id: 'extract', name: '抽出', kinds: ['fluid_extractor'] },
  { id: 'smelt', name: '製錬・鋳造', ids: ['smelter', 'foundry'] },
  { id: 'craft', name: '製作・組立', ids: ['constructor', 'assembler', 'manufacturer'] },
  { id: 'chemical', name: '精製・化学・充填', ids: ['refinery', 'filler', 'electrolyzer', 'synthesizer', 'blender'] },
  { id: 'cooking', name: '調理・農業加工', ids: ['cooker', 'composter', 'spinner'] },
  { id: 'process', name: '加工', kinds: ['processor'] }, // 上の4つに入れていない加工設備
  { id: 'belt', name: 'ベルトコンベア', kinds: ['belt'] },
  { id: 'lift', name: 'コンベアリフト', kinds: [] }, // belt のうち lift のもの（buildGroupOf）
  { id: 'split', name: '分岐・分配', kinds: ['splitter'] },
  { id: 'merge', name: '合流', kinds: ['merger'] },
  { id: 'generate', name: '発電', kinds: ['generator'] },
  { id: 'battery', name: '蓄電', kinds: ['battery'] },
  { id: 'grid', name: '送電', kinds: ['pole', 'wire'] },
  { id: 'storage', name: '倉庫', kinds: ['storage'] },
  { id: 'container', name: 'コンテナ', kinds: ['container'] },
  { id: 'pipe', name: 'パイプ', ids: ['pipe_mk1', 'pipe_mk2'] },
  { id: 'pump', name: 'ポンプ・分岐', kinds: ['pump', 'pipe'] },
  { id: 'tank', name: 'タンク', kinds: ['fluid_tank'] },
  // 乗り物自体と、その乗り物のための施設は分ける（#742）
  { id: 'vehicle', name: '車両', kinds: ['vehicle'] },
  { id: 'road', name: '道路・ターミナル', kinds: ['truck_route', 'truck_terminal', 'gate'] },
  { id: 'rail', name: '線路', kinds: ['rail'] },
  { id: 'station', name: '駅・信号', kinds: ['station', 'cargo_platform', 'rail_signal'] },
  { id: 'loco', name: '機関車', kinds: ['train'] },
  { id: 'wagon', name: '貨車・客車', kinds: [] }, // train のうち機関車につなぐもの（buildGroupOf）
  { id: 'foundation', name: '土台', kinds: ['foundation'] },
  { id: 'slope', name: '斜面', kinds: [] },
  { id: 'wall', name: '壁', kinds: ['wall'] },
  { id: 'roof', name: '屋根', kinds: ['roof'] },
  { id: 'field', name: '畑', kinds: [] }, // foundation のうち畑土台（buildGroupOf）
  { id: 'trough', name: '水やり', kinds: ['water_trough'] },
  { id: 'fence', name: '柵', kinds: ['fence'] },
  { id: 'signal', name: '信号', kinds: ['transformer', 'signal_wire', 'repeater'] },
  { id: 'farmio', name: '投入・回収', kinds: ['dispenser', 'collector'] },
  { id: 'paint', name: '塗装', kinds: ['paint'] },
  { id: 'hub', name: 'Hub・拠点', kinds: ['hub', 'base_terminal', 'space_elevator', 'hub_facility'] },
  { id: 'bench', name: '作業台', kinds: ['craft_table', 'workshop', 'gunsmith'] },
  { id: 'cloud', name: 'クラウド', kinds: ['cloud_io', 'cloud_terminal'] },
  { id: 'practice', name: '練習・チャレンジ', kinds: ['target', 'challenge_terminal'] },
  { id: 'living', name: '住まい', kinds: ['bed'] },
];
const OTHER_GROUP = { id: 'other', name: 'その他', kinds: [] };
const groupById = (id) => BUILD_GROUPS.find((group) => group.id === id);

/** 設備の小分類 */
export function buildGroupOf(def) {
  // buildGroup: 種類とは別の小分類に出す設備（コンテナ積み下ろし場 = 倉庫の「コンテナ」）
  if (def.buildGroup) return groupById(def.buildGroup) ?? OTHER_GROUP;
  if (def.kind === 'foundation' && def.ramp) return groupById('slope');
  if (def.kind === 'foundation' && def.surface === 'farm') return groupById('field');
  if (def.kind === 'belt' && def.lift) return groupById('lift');
  if (def.kind === 'train' && def.placement === 'rail_wagon') return groupById('wagon');
  return BUILD_GROUPS.find((group) => group.ids?.includes(def.id)) ?? BUILD_GROUPS.find((group) => group.kinds?.includes(def.kind)) ?? OTHER_GROUP;
}

/** 建築メニューのタブ（データの分類 flat/slope/wall は「土台・壁」、塗装は「土台の装飾」にまとめる） */
export function buildCategoryOf(def) {
  const category = def.category ?? 'production';
  if (category === 'flat' || category === 'slope' || category === 'wall') return def.kind === 'paint' ? 'decor' : 'structure';
  return category;
}

/** 接続口の矢印を押したとみなす、画面の上の近さ（px） */
const WIRE_ANCHOR_PX = 24;

export class BuildMode {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.selectedTypeId = null;
    this.category = 'production';
    this.rotation = 0;
    this.removeMode = false;
    this.cursor = null; // { x, z, y, raw, snapped? } 設置位置（最小角セル）
    this.focus = new BABYLON.Vector3();
    this.lastPointer = null;
    /** 設置する高さ（輸送設備用） */
    this.level = 0;
    /** 撤去する高さ: null = 自動（指した物）/ 0〜 = 地形からその段にある物だけ */
    this.removeLevel = null;
    /** 上下の方式: 'stair'（階段式）| 'vertical'（垂直式） */
    this.liftMode = 'stair';
    /** 線を引く設備の始点 { x, z, y, dir } */
    this.lineStart = null;
    this.plan = null;
    /** ベルトのカーブ: 0 なし / 1 左に曲がる / 2 右に曲がる */
    this.curveMode = 0;
    /** 最後のポインターがタッチか（タッチならカメラを動かしても設置先を動かさない） */
    this.pointerIsTouch = false;
  }

  /** カーブを選べる設備か（平らなベルトだけ） */
  get canCurve() {
    return this.selectedDef?.kind === 'belt' && !this.selectedDef.lift && !this.removeMode;
  }

  /** カーブ: なし → 左 → 右 */
  cycleCurveMode() {
    if (!this.canCurve) return;
    this.curveMode = (this.curveMode + 1) % 3;
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
  }

  /** 建築メニューに出す設備（Hubなど建築不可のものを除く） */
  /** 建築メニューに出す設備（未解放のものは出さない。2026-11-27 ユーザー指定） */
  buildableTypes() {
    const factory = this.game.factory;
    return [...this.game.data.buildings.values()].filter((def) => def.buildable !== false && !def.legacy && factory.isUnlocked(def.id) && (def.kind !== 'hub' || def.id === this.game.hubTypeId)); // legacy: 幅1の線路など（2026-12-05）
  }

  typesInCategory(category = this.category) {
    // 小分類の順 → 小分類の中の種類の順（駅の後に信号など）→ 解放される順 → データの順（#742）。数字キーの番号もこの順
    const rank = (def) => {
      const group = buildGroupOf(def);
      const index = BUILD_GROUPS.indexOf(group);
      return (index < 0 ? BUILD_GROUPS.length : index) * 100 + Math.max(0, group.kinds?.indexOf(def.kind) ?? 0);
    };
    return this.buildableTypes()
      .filter((def) => buildCategoryOf(def) === category)
      .map((def, order) => ({ def, order }))
      .sort((a, b) => rank(a.def) - rank(b.def) || this.unlockOrder(a.def) - this.unlockOrder(b.def) || a.order - b.order)
      .map((entry) => entry.def);
  }

  /** 解放される順番（最初から使える物は -1、課題で解放されない物は最後） */
  unlockOrder(def) {
    if (!this.unlockOrders) {
      const ids = this.game.hub.tasks.flatMap((task) => task.unlocks ?? []);
      this.unlockOrders = new Map(ids.map((id, index) => [id, index]).reverse());
    }
    if (def.unlockedAtStart) return -1;
    // コンベアリフトや鉄道信号のように、ほかの設備と一緒に解放される物はその設備の順番
    return this.unlockOrders.get(def.id) ?? this.unlockOrders.get(def.unlockedWith ?? def.beltId) ?? this.unlockOrders.size;
  }

  get selectedDef() {
    return this.game.data.buildings.get(this.selectedTypeId) ?? null;
  }

  /** 洞窟の中から建てているか（2.57.0）。建築中の計算は、主人公のいる側（地上か洞窟）の床で行う */
  get inCave() {
    return Boolean(this.game.caveExplorer?.cave);
  }

  /** 主人公のいる側の床を見ている状態で fn を行う。地上からは、入口の穴の坂にベルト・パイプを敷ける */
  inLayer(fn) {
    const { factory } = this.game;
    const pit = !this.inCave && (this.removeMode || ['belt', 'pipe'].includes(this.selectedDef?.kind));
    return factory.inLayer(this.inCave, fn, pit);
  }

  /** 画面で選んだ物が、主人公と同じ側にあるか（岩や地面に隠れた、反対側の物を選ばないように） */
  onThisSide(picked) {
    if (picked?.pickType !== 'building') return !this.inCave;
    const building = this.game.factory.buildings.get(picked.buildingId);
    if (!building) return false;
    if (Boolean(building.inCave) === this.inCave) return true;
    // 入口の坂のベルト・パイプは、外からも中からも見える
    return Boolean(this.game.factory.caveCell(building.x, building.z)?.open);
  }

  /** 電線の相手に選べる設備か。始点を決めたあとは、岩に当たらず届く反対側の物も選べる（入口を通してつなぐ） */
  isWireTarget(building, start) {
    if (Boolean(building.inCave) === this.inCave) return true;
    if (!start || building === start) return false;
    return this.game.factory.checkPlacement(this.selectedDef.id, 0, 0, 0, { ends: [start.id, building.id] }).ok;
  }

  get wireStart() {
    return this.lineStart?.anchorId ? this.game.factory.buildings.get(this.lineStart.anchorId) ?? null : null;
  }

  /** 高さを指定して置く設備か（輸送設備） */
  get usesLevel() {
    const def = this.selectedDef;
    return Boolean(def) && !this.removeMode && !def.onFloor && def.kind !== 'rail' && def.kind !== 'truck_route' && (def.placement === 'line' || def.placement === 'transport' || def.placement === 'lift' || def.kind === 'foundation' || def.kind === 'roof');
  }

  /** 指した所を地面からどれだけ上の面で選ぶか。屋根は壁の上（床 + 2）に出るので、見えている屋根の位置で選ぶ */
  get pickLevel() {
    if (!this.usesLevel) return 0;
    return this.level + (this.selectedDef.kind === 'roof' ? 2 : 0);
  }

  /** 描かない屋根の高さの下限（この高さ以上の屋根を隠す）。建築モードで決まらないときは null */
  get roofCut() {
    if (!this.active) return null;
    if (this.picksRemoveLevel) {
      const f = this.focus;
      return this.inLayer(() => this.game.factory.terrainTop(Math.floor(f.x), Math.floor(f.z))) + this.removeLevel + 0.5;
    }
    // 屋根を置いている間は、置いた屋根が見えるように隠さない
    if (!this.removeMode && this.selectedDef?.kind === 'roof') return Infinity;
    // 縦スライス中は、選んだ段の壁の上にのる屋根も切る
    return this.sliceOn ? this.sliceTop - 0.7 : null;
  }

  enter() {
    if (!this.active) this.game.audio?.play('build');
    this.active = true;
    this.removeMode = false;
    this.removeLevel = null;
    this.lineStart = null;
    this.game.touch?.onBuildStart();
    this.focus.copyFrom(this.game.player.position);
    // 一人称視点のままの建築（2026-12-16 ユーザー「一人称視点でフルプレイ可能に」）: 真上の見下ろしにせず、画面の中央に置く
    if (!this.game.fpAim?.viewFirst) this.game.cameraRig.setMode('build');
    this.game.renderer.setGridVisible(true);
    const pos = this.game.player.position;
    if (!this.game.fpAim?.viewFirst) this.game.renderer.setBuildView?.({ x: pos.x, y: this.game.playerFloor?.() ?? pos.y, z: pos.z });
    this.applySlice();
    // いまの分類に出せる設備がなければ、中身のある最初の分類へ
    if (!this.typesInCategory().length) {
      const first = BUILD_CATEGORIES.find((category) => this.typesInCategory(category.id).length);
      if (first) this.category = first.id;
    }
    if (!this.selectedTypeId || !this.game.factory.isUnlocked(this.selectedTypeId)) {
      this.selectedTypeId = null;
      const firstUnlocked = this.typesInCategory().find((def) => this.game.factory.isUnlocked(def.id));
      this.selectedTypeId = firstUnlocked?.id ?? null;
    }
    this.cursor = null;
    this.game.renderer.setPortMarkersVisible(true);
    this.game.events.emit('build:changed', null);
  }

  exit() {
    if (this.active) this.game.audio?.play('close');
    this.active = false;
    this.cursor = null;
    this.lineStart = null;
    this.padCell = null;
    this.game.cameraRig.setMode('play');
    this.game.renderer.setGridVisible(false);
    this.game.renderer.setBuildView?.(null);
    this.game.renderer.setSlice?.(null);
    this.game.renderer.hideGhost();
    this.game.renderer.showExtendCandidates?.(null);
    this.game.renderer.showWireAnchors(null);
    this.game.renderer.showRemoveHighlight(null);
    this.game.renderer.setPortMarkersVisible(false);
    this.game.renderer.setBuildLevel(null);
    this.game.events.emit('build:changed', null);
  }

  setCategory(category) {
    this.category = category;
    const first = this.typesInCategory().find((def) => this.game.factory.isUnlocked(def.id));
    if (first) this.select(first.id, { auto: true });
    else this.game.events.emit('build:changed', null);
  }

  /** auto: タブを開いて先頭が選ばれただけのとき。「新」の印はプレイヤーが自分で選ぶか、置くまで残す（#711） */
  select(typeId, { auto = false } = {}) {
    this.selectedTypeId = typeId;
    if (!auto) this.game.factory.newUnlocks.delete(typeId);
    const def = this.game.data.buildings.get(typeId);
    this.category = def ? buildCategoryOf(def) : this.category;
    this.removeMode = false;
    this.removeLevel = null;
    this.lineStart = null;
    this.applySlice();
    this.recomputeCursor();
    this.game.events.emit('build:changed', null);
  }

  rotate() {
    if (this.selectedTypeId === GIANT_HUB_ID && !this.removeMode) {
      this.game.hud.toast('Hubの向きは変えられません（出入口は北と南）');
      return;
    }
    this.rotation = (this.rotation + 1) % 4;
    this.recomputeCursor();
  }

  toggleRemoveMode() {
    this.removeMode = !this.removeMode;
    this.removeLevel = null; // 前に選んだ高さが残って、思わぬ物を消さないように毎回「自動」から
    this.lineStart = null;
    this.applySlice();
    this.recomputeCursor();
    this.game.events.emit('build:changed', null);
  }

  /** 縦スライス（1.0.0）: 入にすると、いま置く高さの1段上より上を描かない。高さを変えるとスライスも付いてくる */
  toggleSlice() {
    this.sliceOn = !this.sliceOn;
    this.applySlice();
    this.game.events.emit('build:changed', null);
  }

  applySlice() {
    const renderer = this.game.renderer;
    if (!this.active || !this.sliceOn) {
      renderer.setSlice?.(null);
      return;
    }
    this.sliceTop = this.sliceHeight();
    if (this.inCave) {
      renderer.setSlice?.(null);
      return; // 洞窟の中では、山を切る高さの方を下げる（caveExplorer.updateView）
    }
    renderer.setSlice?.(this.sliceTop);
  }

  /** 縦スライスで切る高さ */
  sliceHeight() {
    const f = this.focus;
    if (this.picksRemoveLevel) return this.game.factory.terrainTop(Math.floor(f.x), Math.floor(f.z)) + this.removeLevel + 2.6;
    const ground = this.game.factory.groundTop?.(Math.floor(f.x), Math.floor(f.z)) ?? 0;
    return ground + this.level + 2.6;
  }

  /** 高さを選んで撤去しているか */
  get picksRemoveLevel() {
    return this.removeMode && this.removeLevel !== null;
  }

  changeLevel(delta) {
    const max = this.game.data.config.build.maxLevel;
    if (this.removeMode) {
      // 自動 → 0段目 → 1段目 …。0段目より下げると自動に戻る。高い土台の上の物にも届くよう、置ける高さの2倍まで
      const next = (this.removeLevel ?? -1) + delta;
      this.removeLevel = next < 0 ? null : Math.min(max * 2, next);
    } else {
      this.level = Math.min(max, Math.max(0, this.level + delta));
    }
    this.applySlice();
    this.recomputeCursor();
    this.game.events.emit('build:changed', null);
  }

  toggleLiftMode() {
    this.liftMode = this.liftMode === 'stair' ? 'vertical' : 'stair';
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
  }

  /** 線を引いている途中なら取り消す。取り消したら true */
  cancelLine() {
    if (this.trace) {
      this.trace = null;
      this.refreshPreview();
    }
    if (!this.lineStart) return false;
    this.lineStart = null;
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
    return true;
  }

  recomputeCursor() {
    if (this.pointerIsTouch && this.cursor?.raw) this.cursor = this.cursorFromGround(this.cursor.raw);
    else if (this.lastPointer) this.cursor = this.cursorFromScreen(this.lastPointer);
    this.refreshPreview();
  }

  /** タッチで決めた設置先を、画面ではなく地面の位置で持ち続けるときの画面座標（カメラが動いた後は使わない） */
  get pickPoint() {
    return this.pointerStale ? null : this.lastPointer;
  }

  /* ------------------------------------------------------------ */
  /* カーソル位置とスナップ                                           */
  /* ------------------------------------------------------------ */

  /** 画面座標 → 設置位置（最小角セル） */
  cursorFromScreen(point) {
    // 一人称視点の建築は、画面の中央（照準）が置き場所
    if (this.game.fpAim?.eyeMode) point = { x: this.game.canvas.clientWidth / 2, y: this.game.canvas.clientHeight / 2 };
    // コントローラーの十字キーで動かしたマス（gamepad.stepBuildCursor）。スティック・マウス・タッチで解除
    if (this.padCell) return this.cursorFromGround({ x: this.padCell.x + 0.5, y: 0, z: this.padCell.z + 0.5 });
    // 撤去の高さは、土台を除いた地形から数える（2階の床の下の物も選べるように）
    if (this.picksRemoveLevel) {
      const levelPoint = this.game.renderer.pickTerrainPoint(point.x, point.y, this.removeLevel, (x, z) => this.game.factory.terrainTop(x, z));
      return levelPoint ? this.cursorFromGround(levelPoint) : null;
    }
    // 高さは「地面（地形の段・土台）からの高さ」。地面の高さはセルごとに違う
    const level = this.pickLevel;
    const groundPoint = this.pickAreaPlane(point) ?? this.game.renderer.pickTerrainPoint(point.x, point.y, level);
    // 電線は、指した電柱・設備（の接続口）を優先する（背の高い設備は地面より先に当たる）
    if (this.selectedDef?.placement === 'wire' && !this.removeMode) {
      const marked = this.wireAnchorOnScreen(point);
      if (marked) return this.wireCursor(connectorPoint(this.game.data.buildings.get(marked.typeId), marked), marked);
      const picked = this.pickBuilding(point);
      const def = picked ? this.game.data.buildings.get(picked.typeId) : null;
      if (isLineAnchorDef(this.selectedDef, def)) return this.wireCursor(groundPoint ?? connectorPoint(def, picked), picked);
    }
    if (!groundPoint) return null;
    return this.cursorFromGround(groundPoint);
  }

  /**
   * ブロック類の反対の角は、始点と同じ高さの水平面で選ぶ（#740）。
   * 地面をたどると、谷の上では谷底のマスを指してしまい、向こう岸まで渡せない
   */
  pickAreaPlane(point) {
    const def = this.selectedDef;
    if (this.removeMode || !this.lineStart || !['foundation', 'roof'].includes(def?.kind)) return null;
    const hit = this.game.renderer.pickPlanePoint(point.x, point.y, this.areaBaseY(def));
    const limit = this.game.data.config.build.maxAreaSide ?? 32;
    // 一人称視点でほぼ水平を向いているときなど、平面と遠くで交わるときは地面で選ぶ
    if (!hit || Math.hypot(hit.x - this.lineStart.x, hit.z - this.lineStart.z) > limit * 3) return null;
    return hit;
  }

  /**
   * 電線のつなぎ先を探す（2026-12-02: 電線は電柱→電柱・電柱→設備の接続口だけ）。
   * 近くの電柱、近くの接続口、指した所にある電気の設備の順に選ぶ。無ければ null（地面には置けない）。
   */
  findWireAnchor(groundPoint) {
    const factory = this.game.factory;
    let best = null;
    for (const building of factory.buildings.values()) {
      const def = this.game.data.buildings.get(building.typeId);
      if (!isLineAnchorDef(this.selectedDef, def) || !this.isWireTarget(building, this.wireStart)) continue;
      const point = connectorPoint(def, building);
      const distance = Math.hypot(point.x - groundPoint.x, point.z - groundPoint.z);
      const reach = def.kind === 'pole' ? 0.75 : 1.0;
      if (distance <= reach && (!best || distance < best.distance)) best = { building, distance };
    }
    if (best) return best.building;
    const id = factory.space.get(Math.floor(groundPoint.x), 0, Math.floor(groundPoint.z));
    const building = id ? factory.buildings.get(id) : null;
    return building && isLineAnchorDef(this.selectedDef, this.game.data.buildings.get(building.typeId)) ? building : null;
  }

  /**
   * 画面に出ている接続口の矢印のうち、指した所にいちばん近い物の設備（2.46.0）。
   * 矢印は電柱の上などの高い所にあるので、地面の位置で探すと、画面の端では矢印を押しても選べない
   */
  wireAnchorOnScreen(point) {
    const { data, factory, renderer } = this.game;
    let best = null;
    for (const building of factory.buildings.values()) {
      const def = data.buildings.get(building.typeId);
      if (!isLineAnchorDef(this.selectedDef, def) || !this.isWireTarget(building, this.wireStart)) continue;
      const screen = renderer.effects.project(connectorPoint(def, building));
      const distance = Math.hypot(screen.x - point.x, screen.y - point.y);
      if (screen.depth > 0 && screen.depth < 1 && distance <= WIRE_ANCHOR_PX && (!best || distance < best.distance)) best = { building, distance };
    }
    return best?.building ?? null;
  }

  wireCursor(groundPoint, anchor = undefined) {
    const found = anchor === undefined ? this.findWireAnchor(groundPoint) : anchor;
    const x = Math.round(groundPoint.x);
    const z = Math.round(groundPoint.z);
    return { x, z, y: 0, raw: groundPoint, vertex: true, anchorId: found?.id ?? null };
  }

  /** 電線をつなげる所（設備の接続口・電柱）の一覧。電線モードで矢印を出す */
  wireAnchorPoints() {
    const points = [];
    // 始点を決めたあとは、始点から届かない所（電線の最大の長さより遠い）を赤い矢印にする（2026-12-16）
    const factory = this.game.factory;
    const startBuilding = this.lineStart?.anchorId ? factory.buildings.get(this.lineStart.anchorId) : null;
    const start = startBuilding ? connectorPoint(this.game.data.buildings.get(startBuilding.typeId), startBuilding) : null;
    const max = lineMaxLength(this.selectedDef, this.game.data.config);
    for (const building of factory.buildings.values()) {
      const def = this.game.data.buildings.get(building.typeId);
      if (!isLineAnchorDef(this.selectedDef, def) || !this.isWireTarget(building, startBuilding)) continue;
      const point = connectorPoint(def, building);
      const far = start && building !== startBuilding && wireLength([start, point]) > max;
      points.push({ x: point.x, y: point.y + (def.kind === 'pole' ? 0.3 : def.sprinkler ? 0.5 : 0.2), z: point.z, kind: building.inCave && !this.inCave ? 'cave' : far ? 'far' : def.kind === 'pole' || isHoseSourceDef(def) ? 'pole' : 'machine' });
    }
    return points;
  }

  /** 地面の点 → 設置位置（最小角セル） */
  cursorFromGround(groundPoint) {
    const level = this.usesLevel ? this.level : 0;
    const factory = this.game.factory;
    const groundOf = (x, z) => factory.groundLevel(x, z);
    const def = this.selectedDef;
    if (!def || this.removeMode) {
      const x = Math.floor(groundPoint.x);
      const z = Math.floor(groundPoint.z);
      return { x, z, y: this.picksRemoveLevel ? factory.terrainTop(x, z) + this.removeLevel : groundOf(x, z), raw: groundPoint };
    }
    if (def.placement === 'wire') return this.wireCursor(groundPoint);
    if (def.placement === 'edge') {
      // 壁: グリッドの縁に吸着する。回転が偶数なら横の線（z が整数）、奇数なら縦の線（x が整数）
      const span = def.span ?? 1;
      const horizontal = this.rotation % 2 === 0;
      const x = horizontal ? Math.round(groundPoint.x - span / 2) : Math.round(groundPoint.x);
      const z = horizontal ? Math.round(groundPoint.z) : Math.round(groundPoint.z - span / 2);
      return { x, z, y: factory.walls.baseLevel(def, x, z, this.rotation) + level, raw: groundPoint };
    }
    if (def.placement === 'vertex') {
      // 電柱はグリッドの頂点（セルの角）に吸着する
      const vx = Math.round(groundPoint.x);
      const vz = Math.round(groundPoint.z);
      return { x: vx, z: vz, y: factory.vertexLevel(vx, vz), raw: groundPoint, vertex: true };
    }
    // 2×2単位の設備（土台・塗装・トラック用の道）は偶数の格子にそろえる
    const tile = def.tile ?? 1;
    const snap = (value) => Math.floor(value / tile) * tile;
    if (def.placement === 'area' || def.placement === 'paint' || def.placement === 'rail_vehicle' || def.placement === 'rail_wagon') {
      const x = snap(groundPoint.x);
      const z = snap(groundPoint.z);
      return { x, z, y: groundOf(x, z), raw: groundPoint };
    }
    if (def.placement === 'lift') {
      // コンベアリフト: 1回目で底の高さ、2回目で上の高さ（どちらも 地面+N）。2回目は場所を1回目のセルに固定する
      const x = this.lineStart ? this.lineStart.x : snap(groundPoint.x);
      const z = this.lineStart ? this.lineStart.z : snap(groundPoint.z);
      return { x, z, y: this.lineFloor(def, x, z) + level, raw: groundPoint };
    }
    if (def.placement === 'line' || def.placement === 'transport') {
      const x = snap(groundPoint.x);
      const z = snap(groundPoint.z);
      const cell = { x, z, y: this.lineFloor(def, x, z) + level, raw: groundPoint };
      // ベルトは設備の搬入出口に吸着しない（なぞった・タップした所にそのまま置く。2026-12-02 ユーザー指定）
      if (def.kind === 'pipe' && !def.junction) return this.snapToItemPort(cell, groundPoint, 'fluid');
      // 上書き設置（ポンプ・十字分岐・分配器・合流機）: 列の中の敷いたパイプ・ベルトの高さに合わせる
      if (factory.overlayKindOf(def)) {
        const target = factory.overlayTargetAt(def, x, z, cell.y, { anyLevel: true });
        if (target) return { ...cell, y: target.y ?? 0, snapped: 'overlay' };
      }
      return cell;
    }

    if (def.id === GIANT_HUB_ID) {
      // 巨大Hub: 向きは固定。床の高さは敷地でいちばん多い高さに合わせる
      const x = Math.round(groundPoint.x - def.size.width / 2);
      const z = Math.round(groundPoint.z - def.size.depth / 2);
      return { x, z, y: factory.giantHub.levelFor(x, z), raw: groundPoint, snapped: null };
    }
    const size = rotatedSize(def.size, this.rotation);
    let x = Math.round(groundPoint.x - size.width / 2);
    let z = Math.round(groundPoint.z - size.depth / 2);
    let snapped = null;

    // 採掘機は近くの鉱床にスナップ（オブジェクトスナップ）
    if (def.placement === 'resource_node') {
      let best = null;
      const isFluid = (resource) => this.game.data.items.get(resource)?.category === 'fluid';
      const nodes = this.inCave ? this.game.caveExplorer.cave.nodes : factory.resourceNodes.values();
      for (const node of nodes) {
        // 抽出機は対応する液体の源、採掘機は鉱床にだけ吸着する
        if (def.nodeResources ? !def.nodeResources.includes(node.resource) : isFluid(node.resource)) continue;
        const distance = Math.hypot(node.x + 1 - groundPoint.x, node.z + 1 - groundPoint.z);
        if (distance < 2.2 && (!best || distance < best.distance)) best = { node, distance };
      }
      if (best) {
        x = best.node.x;
        z = best.node.z;
        snapped = 'node';
      }
    } else if (def.placement === 'vehicle') {
      // トラックはトラック用の道の区画（2×2）にぴったり置く
      const tile = this.game.vehicles.tileOf(Math.floor(groundPoint.x), Math.floor(groundPoint.z));
      if (tile) {
        x = tile.x;
        z = tile.z;
        snapped = 'road';
      }
    } else {
      // 置いてあるベルトの端に、搬入出口がそろう位置へスナップ（ラインスナップ）
      const lineSnap = this.snapMachineToBelt(def, groundPoint);
      if (lineSnap) {
        x = lineSnap.x;
        z = lineSnap.z;
        snapped = 'belt';
      }
    }
    // 道が一体になったターミナル（2026-12-05）: 中の道がトラック用の道（2×2単位）とつながるよう、偶数の格子にそろえる
    if (def.roadLane) {
      x = Math.floor(x / 2) * 2;
      z = Math.floor(z / 2) * 2;
    }
    return { x, z, y: factory.baseLevelFor(def, x, z, this.rotation), raw: groundPoint, snapped };
  }

  /** ベルトの始点・終点を、近くの設備の搬入出口の正面へ吸着させる（ポートスナップ） */
  snapToItemPort(cell, raw, kind = 'item') {
    const factory = this.game.factory;
    const wantOutput = !this.lineStart; // 始点は搬出口、終点は搬入口に吸着（パイプは向きを問わない）
    let best = null;
    for (const building of factory.buildings.values()) {
      const def = this.game.data.buildings.get(building.typeId);
      if (!def.ports) continue;
      for (const port of worldPorts(def, building)) {
        // 高さの違う搬入出口にも吸着する（その高さまで階段式・垂直式で上り下りする）
        if (port.kind !== kind || port.y < cell.y - this.level) continue;
        const isOutput = port.io === 'out' || port.io === 'both';
        const isInput = port.io === 'in' || port.io === 'both';
        if (kind === 'item' && (wantOutput ? !isOutput : !isInput)) continue;
        const outside = portOutsideCell(port);
        // パイプ: 口の前のマスか、設備の口のあるマスを指したときだけ吸着する（1マス隣からも横へ引けるように。2026-12-23）
        const pointed = (x, z) => Math.floor(raw.x) === x && Math.floor(raw.z) === z;
        if (kind === 'fluid' && !pointed(outside.x, outside.z) && !pointed(port.x, port.z)) continue;
        // パイプ: もう何か置いてある口の前には吸着しない（そこのパイプの端から引けるように）
        if (kind === 'fluid' && factory.space.get(outside.x, port.y, outside.z)) continue;
        const distance = Math.hypot(outside.x + 0.5 - raw.x, outside.z + 0.5 - raw.z);
        const score = distance + (port.y === cell.y ? 0 : 0.3);
        if (distance < 1.6 && (!best || score < best.distance)) best = { outside, port, distance: score };
      }
    }
    if (!best) return cell;
    return {
      x: best.outside.x,
      z: best.outside.z,
      y: best.port.y,
      raw,
      snapped: 'port',
      // 始点: 搬出口から出る向き。終点: 搬入口へ入る向き
      dir: wantOutput ? best.port.side : opposite(best.port.side),
    };
  }

  /** 設備を、近くのベルトの端に搬入出口がそろう位置へ吸着させる */
  snapMachineToBelt(def, raw) {
    if (!def.ports?.some((port) => port.kind === 'item')) return null;
    const factory = this.game.factory;
    const conveyor = factory.conveyor;
    if (conveyor.dirty) conveyor.rebuild();
    const size = rotatedSize(def.size, this.rotation);
    const levelY = factory.baseLevelFor(def, Math.round(raw.x - size.width / 2), Math.round(raw.z - size.depth / 2), this.rotation); // 置く所の地面の高さ（高い土地でも吸着する）
    const probe = { x: 0, z: 0, rotation: this.rotation, y: 0 };
    const portCells = worldPorts(def, probe);
    let best = null;
    for (const belt of factory.buildings.values()) {
      const beltDef = this.game.data.buildings.get(belt.typeId);
      if (beltDef.kind !== 'belt' || (belt.y ?? 0) !== levelY) continue;
      const near = Math.hypot(belt.x + 0.5 - raw.x, belt.z + 0.5 - raw.z);
      if (near > 4) continue;
      const ends = itemEnds(beltDef, belt);
      // ベルトの出口の先に、設備の搬入口を置く
      const out = ends.outputs[0];
      if (out && !(conveyor.outLinks.get(belt.id) ?? [])[0]) {
        const target = exitTargetCell(out);
        for (const port of portCells) {
          if (port.kind !== 'item' || port.io === 'out' || opposite(port.side) !== out.dir) continue;
          best = this.pickCloser(best, def, target.x - port.x, target.z - port.z, raw);
        }
      }
      // ベルトの入口（背面）の手前に、設備の搬出口を置く
      const sources = conveyor.inLinks.get(belt.id) ?? [];
      if (!sources.some(Boolean) && ends.inputs[0]) {
        const back = { x: belt.x - DIRS[belt.rotation].x, z: belt.z - DIRS[belt.rotation].z };
        for (const port of portCells) {
          if (port.kind !== 'item' || port.io === 'in' || port.side !== belt.rotation) continue;
          best = this.pickCloser(best, def, back.x - port.x, back.z - port.z, raw);
        }
      }
    }
    return best && best.distance < 2.5 ? best : null;
  }

  pickCloser(best, def, x, z, raw) {
    const size = rotatedSize(def.size, this.rotation);
    const distance = Math.hypot(x + size.width / 2 - raw.x, z + size.depth / 2 - raw.z);
    if (best && best.distance <= distance) return best;
    const check = this.game.factory.checkPlacement(def.id, x, z, this.rotation, { ignoreCost: true, y: this.game.factory.baseLevelFor(def, x, z, this.rotation) });
    if (!check.ok) return best;
    return { x, z, distance };
  }

  /* ------------------------------------------------------------ */
  /* 線を引く設備の経路                                               */
  /* ------------------------------------------------------------ */

  /**
   * 始点から終点までの部品の並びを作る。
   * otherWay: L字の曲がり方を逆にする（先に進む軸を入れ替える）
   * @returns {{ pieces: Array<{x,y,z,rotation,shape}>, error?: string }}
   */
  planLine(start, end, { otherWay = false } = {}) {
    const pieces = [];
    const y0 = start.y;
    const y1 = end.y;
    const dy = y1 - y0;

    // 水平の経路（L字）。始点が搬出口に吸着していればその向きから出る
    const cells = [{ x: start.x, z: start.z }];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    let firstAxisX = Math.abs(dx) >= Math.abs(dz);
    if (start.dir !== undefined && start.dir !== null) firstAxisX = DIRS[start.dir].x !== 0 ? dx !== 0 || dz === 0 : dz === 0;
    if (otherWay) firstAxisX = !firstAxisX;
    const tile = this.selectedDef?.tile ?? 1;
    const walk = (axisX) => {
      const last = cells[cells.length - 1];
      const target = axisX ? end.x : end.z;
      let value = axisX ? last.x : last.z;
      while (value !== target) {
        value += Math.sign(target - value) * Math.min(tile, Math.abs(target - value));
        cells.push(axisX ? { x: value, z: last.z } : { x: last.x, z: value });
      }
    };
    walk(firstAxisX);
    const firstLeg = cells.length;
    walk(!firstAxisX);
    const hasSecondLeg = cells.length > firstLeg;

    // 各セルの進行方向
    const dirs = cells.map((cell, index) => {
      if (index < cells.length - 1) return dirBetween(cell, cells[index + 1]);
      if (end.dir !== undefined && end.dir !== null) return end.dir;
      return cells.length > 1 ? dirBetween(cells[index - 1], cell) : this.rotation;
    });
    if (cells.length === 1 && start.dir !== undefined && start.dir !== null) dirs[0] = start.dir;
    if (this.selectedDef?.onFloor) return { pieces: this.piecesOnFloor(cells, dirs) };

    if (dy === 0) return { pieces: this.piecesOnGround(cells, dirs, cells.map(() => y0)) };

    // 坂ベルト（2026-12-16）: 始点も終点も地面にあり、道筋に進む向きの坂があるときは、地面に沿って敷く（坂は斜めのベルト、段差はリフト）
    if (this.selectedDef?.kind === 'belt') {
      const factory = this.game.factory;
      const onGround = (cell, y) => y === factory.groundTop(cell.x, cell.z);
      const hasSlope = cells.some((cell, index) => factory.slopeBeltFits(cell.x, cell.z, dirs[index], 1) || factory.slopeBeltFits(cell.x, cell.z, dirs[index], -1));
      if (hasSlope && onGround(cells[0], y0) && onGround(cells[cells.length - 1], y1)) return { pieces: this.piecesOnGround(cells, dirs, cells.map(() => -Infinity)) };
    }

    // パイプは垂直式だけ（階段式はベルト用）
    if (this.liftMode === 'vertical' || cells.length === 1 || this.selectedDef?.kind === 'pipe') {
      // 垂直式: 始点で上下し、その高さで水平に進む（地形に当たる所は地面の上まで上げる）
      return { pieces: this.piecesOnGround(cells, dirs, cells.map(() => y1), y0) };
    }

    // 階段式: 1段につき水平3ブロック。最初のまっすぐな区間で上下する
    const needed = Math.abs(dy) * 3;
    // 曲がり角のセルは平らなベルトにする必要があるので、2本目の区間がある場合は1セル余分に要る
    const available = hasSecondLeg ? firstLeg - 1 : firstLeg;
    if (available < needed) {
      return { pieces: [], error: `階段式は1段につき水平に3ブロック必要です（あと${needed - available}ブロック）` };
    }
    const sign = Math.sign(dy);
    for (let stepIndex = 0; stepIndex < Math.abs(dy); stepIndex += 1) {
      const cell = cells[stepIndex * 3];
      pieces.push({ x: cell.x, z: cell.z, y: y0 + sign * stepIndex, rotation: dirs[0], shape: { ramp: sign } });
    }
    cells.slice(needed).forEach((cell, index) => pieces.push({ x: cell.x, z: cell.z, y: y1, rotation: dirs[index + needed], shape: null }));
    // 階段が地形に当たるときは、垂直式に切り替えて地面の上を通す
    const def = this.selectedDef;
    if (def && pieces.some((piece) => buildingCells(def, piece).some((cell) => cell.y < this.lineFloor(def, cell.x, cell.z)))) {
      return { pieces: this.piecesOnGround(cells, dirs, cells.map(() => y1), y0) };
    }
    return { pieces };
  }

  /** 線の設備を置く床の高さ。線路・トラック用の道は坂に沿う（段の高さ）、ベルト・パイプは坂の上の端・土台の上 */
  lineFloor(def, x, z) {
    const factory = this.game.factory;
    if (def?.kind === 'rail' || def?.kind === 'truck_route') return factory.groundLevel(x, z);
    return factory.groundTop(x, z);
  }

  /**
   * 道筋のセルと、各セルで通したい高さから部品を作る（2026-12-03 ユーザー指定: 地形に当たる所は自動で地面の上に乗せる）。
   * 高さは各セルの床より下にならないよう持ち上げ、高さの変わる所は垂直式で上り下りする。
   * 上りは低い側（手前）のセル、下りは低い側（先）のセルで上下するので、上下の部分も地面に埋まらない。
   * @param {number} [startIn] 始点のセルに入ってくる高さ（垂直式で始点から上下するとき）
   */
  piecesOnGround(cells, dirs, heights, startIn) {
    const def = this.selectedDef;
    const fixed = def?.kind === 'rail' || def?.kind === 'truck_route'; // 高さを変えられない（土台で調整する）
    const h = heights.map((value, index) => (fixed ? value : Math.max(value, this.lineFloor(def, cells[index].x, cells[index].z))));
    const n = cells.length;
    // 坂ベルト（2026-12-16 仕様「坂ベルトを入れる」）: 地面を這うベルトが、進む向きに上る（下る）坂のマスを通るときは、
    // リフトにせず坂に沿って斜めに敷く。そのマスの入口の高さ hIn と出口の高さ hOut を坂の低い段・高い段にする
    const hIn = [...h];
    const hOut = [...h];
    const slope = new Array(n).fill(0);
    if (def?.kind === 'belt') {
      const factory = this.game.factory;
      for (let i = 0; i < n; i += 1) {
        const { x, z } = cells[i];
        const top = factory.groundTop(x, z);
        if (h[i] !== top) continue; // 浮かせて通すベルトは坂に沿わない
        const prevOut = i > 0 ? hOut[i - 1] : startIn;
        const low = top - 1;
        if (factory.slopeBeltFits(x, z, dirs[i], 1) && (prevOut === undefined || prevOut === low)) {
          slope[i] = 1;
          hIn[i] = low;
          hOut[i] = top;
        } else if (factory.slopeBeltFits(x, z, dirs[i], -1) && (prevOut === undefined || prevOut === top) && (i === n - 1 || h[i + 1] <= low)) {
          slope[i] = -1;
          hIn[i] = top;
          hOut[i] = low;
        }
      }
    }
    const pieces = [];
    for (let i = 0; i < n; i += 1) {
      if (slope[i]) {
        pieces.push({ x: cells[i].x, z: cells[i].z, y: hIn[i], rotation: dirs[i], shape: { slope: slope[i] } });
        continue;
      }
      let input = i > 0 && hOut[i - 1] > h[i] ? hOut[i - 1] : h[i];
      if (i === 0 && startIn !== undefined) input = fixed ? startIn : Math.max(startIn, this.lineFloor(def, cells[0].x, cells[0].z));
      const output = i < n - 1 && hIn[i + 1] > h[i] ? hIn[i + 1] : h[i];
      pieces.push({ x: cells[i].x, z: cells[i].z, y: input, rotation: dirs[i], shape: output !== input ? { lift: output - input } : null });
    }
    return pieces;
  }

  /**
   * 床に線を引くように敷く物（銅線・柵、def.onFloor）の部品。高さは選ばず、各マスの床に置く。
   * もう敷いてあるマスは飛ばす（途中から枝分かれさせたり、交差させたりできる）。
   * 銅線は、両端が信号の部品（変圧器・投入機など）の上なら、そのマスも飛ばす（部品から部品へなぞれる）
   */
  piecesOnFloor(cells, dirs) {
    const { factory, data } = this.game;
    const { kind } = this.selectedDef;
    return cells.map((cell, index) => ({ x: cell.x, z: cell.z, y: this.lineFloor(this.selectedDef, cell.x, cell.z), rotation: dirs[index], shape: null })).filter((piece, index) => {
      const there = factory.buildings.get(factory.space.get(piece.x, piece.y, piece.z));
      const kindThere = there && data.buildings.get(there.typeId).kind;
      if (kindThere === kind || (kind === 'fence' && kindThere === 'fence_gate')) return false;
      const isEnd = index === 0 || index === cells.length - 1;
      return !(kind === 'signal_wire' && isEnd && cells.length > 1 && SIGNAL_PART_KINDS.has(kindThere));
    });
  }

  /** 線の設置計画を作り、置けるか調べる */
  computeLinePlan() {
    const def = this.selectedDef;
    if (!def || !this.cursor) return null;
    const start = this.lineStart ?? this.cursor;
    const end = this.lineStart ? this.cursor : this.cursor;
    if ((def.kind === 'rail' || def.kind === 'truck_route') && start.y !== end.y) return { pieces: [], ok: false, reason: `${def.kind === 'rail' ? '線路' : 'トラック用の道'}は高さの違う所をつなげません（土台で高さをそろえてください）` };
    const plan = this.checkedLine(def, start, end);
    // パイプは口からすぐ曲げてもつながる。まっすぐ出ると別の設備に重なるときは、先に曲がる道筋で引く（2.75.0）
    if (!plan.ok && def.kind === 'pipe' && start.x !== end.x && start.z !== end.z) {
      const other = this.checkedLine(def, start, end, { otherWay: true });
      if (other.ok) return other;
    }
    return plan;
  }

  checkedLine(def, start, end, options) {
    const { pieces, error } = this.planLine(start, end, options);
    if (error) return { pieces: [], ok: false, reason: error };
    this.markCorners(def, pieces);
    const rewires = this.assignPipeLinks(def, pieces);
    return { ...this.checkPieces(def, pieces), rewires };
  }

  /** 部品を順に置いて、置いた設備を返す */
  placePieces(def, pieces) {
    return pieces.map((piece) => this.game.factory.place(def.id, piece.x, piece.z, piece.rotation, null, { y: piece.y, shape: piece.shape }).building).filter(Boolean);
  }

  /** 置いた物の搬出入口が、段違いでベルトとつながっていなければ知らせる（2.75.0） */
  warnLevelGaps(buildings) {
    const { conveyor } = this.game.factory;
    const texts = new Set(buildings.flatMap((building) => conveyor.levelGapsOf(building)).map((gap) => levelGapText(gap, this.game.data.buildings.get(gap.machine.typeId).name)));
    for (const text of texts) this.game.hud.toast(text, 'warn');
  }

  /**
   * ベルトの曲がり角に印を付ける。piece.turn = 1 左折 / 2 右折（プレビューの曲がった矢印用）。
   * カーブ中は角を shape.curve で固定し、1マスだけのときは選んだカーブで置く。
   */
  markCorners(def, pieces) {
    if (def.kind !== 'belt') return;
    pieces.forEach((piece, index) => {
      if (piece.shape) return;
      const prev = pieces[index - 1];
      let side = 0;
      if (prev && !prev.shape?.lift && !prev.shape?.ramp && !prev.shape?.slope && prev.y === piece.y) {
        const dIn = dirBetween(prev, piece);
        if (dIn === turn(piece.rotation, 1)) side = 1;
        else if (dIn === turn(piece.rotation, 3)) side = 2;
      }
      if (pieces.length === 1 && this.curveMode) side = this.curveMode;
      if (!side) return;
      piece.turn = side;
      if (this.curveMode) piece.shape = { curve: side };
    });
  }

  /**
   * パイプの口（pipeLinks.js）を決める。道筋の前のセルの側を from、次のセルの側を rotation にする。
   * 両端は、隣の液体口・こちらを向いたパイプの端・十字分岐へ向ける。
   * 既存のパイプの開いた端のセルから（へ）引いたときは、そのセルには置かず、その端を曲げてつなぐ（rewires）。
   * pieces は書き換える（端のセルを除くことがある）。
   * @returns {Array<{buildingId, link, dir}>} 置いたあとに向きを変える既存のパイプ
   */
  assignPipeLinks(def, pieces) {
    if (def?.kind !== 'pipe' || def.junction || !pieces.length) return [];
    const network = collectPipeNetwork(this.game.factory.buildings.values(), this.game.data);
    const rewires = [];
    let continued = null; // 延ばし始めた既存のパイプのセル
    // 端のセルが既存のパイプの端なら、そこから延ばす
    if (pieces.length >= 2 && !pieces[0].shape) {
      const next = pieces[1];
      const result = continueFromPipe(network, pieces[0], dirBetween(pieces[0], next));
      if (result?.skip && next.y === pieces[0].y) {
        if (result.rewire) rewires.push(result.rewire);
        continued = pieces.shift();
      }
    }
    if (pieces.length >= 2) {
      const last = pieces[pieces.length - 1];
      const prev = pieces[pieces.length - 2];
      const result = !prev.shape?.lift ? continueFromPipe(network, last, dirBetween(last, prev)) : null;
      if (result?.skip && prev.y === last.y) {
        if (result.rewire && result.rewire.buildingId !== rewires[0]?.buildingId) rewires.push(result.rewire);
        pieces.pop();
        // 1つ前が新しい終点。既存のパイプの方へ向ける
        prev.rotation = dirBetween(prev, last);
        prev.toExisting = true;
      }
    }
    pieces.forEach((piece, index) => {
      const prev = pieces[index - 1];
      let from = prev ? dirBetween(piece, prev) : -1;
      if (from < 0 || from === piece.rotation) from = opposite(piece.rotation);
      piece.shape = { ...(piece.shape ?? {}), from };
    });
    const first = pieces[0];
    const last = pieces[pieces.length - 1];
    const startCell = { x: first.x, y: first.y, z: first.z };
    const endCell = { x: last.x, y: last.y + (last.shape?.lift ?? 0), z: last.z };
    // 既存の端から延ばした始点は、その端の方を from にする
    if (continued) {
      const toward = dirBetween(first, continued);
      if (toward >= 0 && toward !== first.rotation) first.shape.from = toward;
    }
    if (pieces.length === 1 && !first.shape?.lift && !continued && !last.toExisting) {
      // 1マスだけ: 両側のつながる相手を探す（見つからなければ選んだ向きの直管）
      const a = findEndConnection(network, startCell, [], opposite(first.rotation));
      const b = a ? findEndConnection(network, startCell, [a.dir], opposite(a.dir)) : null;
      if (a) {
        first.shape.from = a.dir;
        first.rotation = b ? b.dir : opposite(a.dir);
      }
      return rewires;
    }
    if (!continued) {
      const start = findEndConnection(network, startCell, first.shape?.lift ? [] : [first.rotation], first.shape.from);
      if (start) first.shape.from = start.dir;
    }
    if (!last.toExisting) {
      const end = findEndConnection(network, endCell, last.shape?.lift || pieces.length === 1 ? [] : [last.shape.from], last.rotation);
      if (end && !(pieces.length === 1 && !last.shape?.lift && end.dir === first.shape.from)) last.rotation = end.dir;
    }
    delete last.toExisting;
    return rewires;
  }

  /** 開いた端のパイプの向きを変えて、新しく置いたパイプとつなぐ */
  applyPipeRewires(rewires) {
    if (!rewires?.length) return;
    const factory = this.game.factory;
    for (const { buildingId, link, dir } of rewires) {
      const building = factory.buildings.get(buildingId);
      if (!building) continue;
      if (link === 'rotation') building.rotation = dir;
      else building.shape = { ...(building.shape ?? {}), from: dir };
    }
    factory.fluids.markDirty();
    this.game.renderer.pipes.markDirty();
  }

  /** 部品の並びが置けるか（1つずつの判定と、まとめて払えるか） */
  checkPieces(def, pieces) {
    if (!pieces.length) return { pieces, ok: false, reason: `すでに${def.name}があります` };
    const factory = this.game.factory;
    let ok = true;
    let reason = null;
    const results = pieces.map((piece) => {
      const check = factory.checkPlacement(def.id, piece.x, piece.z, piece.rotation, { y: piece.y, shape: piece.shape, ignoreCost: true });
      if (!check.ok) {
        ok = false;
        reason = reason ?? check.reason;
      }
      return { ...piece, ok: check.ok, cells: buildingCells(def, piece) };
    });
    // まとめて払えるか
    if (ok && !factory.creative) {
      const total = new Map();
      for (const piece of pieces) {
        for (const entry of factory.placementCost(def, piece)) total.set(entry.item, (total.get(entry.item) ?? 0) + entry.amount);
      }
      const need = [...total].map(([item, amount]) => ({ item, amount }));
      if (!this.game.factory.materials.hasAll(need)) {
        ok = false;
        reason = `素材が足りません（${need.map((entry) => `${this.game.data.itemName(entry.item)}×${entry.amount}`).join('、')}）`;
      }
    }
    return { pieces: results, ok, reason };
  }

  /* ------------------------------------------------------------ */
  /* なぞって敷く（ベルト・パイプ・線路）                              */
  /* ------------------------------------------------------------ */
  /** 押した所から、なぞった道筋どおりに敷く。動かさずに離したら従来の「始点→終点」のクリック操作になる */
  /*
   * スマホ（#744）: 1本指は設置（置く場所を指で動かす）となぞって敷く、2本指はいつも移動とカメラ距離。
   * 2本目の指を置いたら、1本目の指で動かした置き場所・なぞりを指を置く前に戻す（決めた始点は残す）
   */
  beginTouch(point) {
    this.touchBefore = { cursor: this.cursor, lastPointer: this.lastPointer, pointerStale: this.pointerStale, pickedForRemoval: this.pickedForRemoval };
    this.touchStart = point;
    this.touchMoved = false;
    this.onPointerMove(point);
  }

  moveTouch(point) {
    if (!this.touchStart) return;
    // 指の小さなぶれはタップのまま（なぞりの遊び E14 と同じ 10px）
    if (!this.touchMoved && Math.hypot(point.x - this.touchStart.x, point.y - this.touchStart.y) <= 10) return;
    this.touchMoved = true;
    this.onPointerMove(point);
  }

  abortTouch() {
    this.trace = null;
    this.touchStart = null;
    if (!this.touchBefore) return;
    Object.assign(this, this.touchBefore);
    this.touchBefore = null;
    this.refreshPreview();
  }

  /** 2本指のスライドで見る場所を動かす（px。指の下の地面が指に付いてくる） */
  slideView({ x, y }) {
    if (!x && !y) return;
    const rig = this.game.cameraRig;
    const w = this.game.canvas.clientWidth || 1;
    const h = this.game.canvas.clientHeight || 1;
    const perPixel = w < h ? (rig.zoom * 0.8) / w : rig.zoom / h;
    const forward = rig.groundForward();
    const right = rig.groundRight();
    this.focus.x += (-right.x * x + forward.x * y) * perPixel;
    this.focus.z += (-right.z * x + forward.z * y) * perPixel;
    this.pointerStale = true; // 決めた置き場所は地面の位置で残す
  }

  onPointerDown(point, event) {
    if (!this.active || this.removeMode || this.lineStart) return;
    if (event.pointerType !== 'touch' && event.button !== 0) return;
    const def = this.selectedDef;
    if (!def || def.placement !== 'line') return;
    this.lastPointer = point;
    const cursor = this.cursorFromScreen(point);
    if (!cursor) return;
    this.cursor = cursor;
    // コントローラーは照準が画面の中央に固定で、動くのはカメラ。画面上の遊び（E14）を測れないので、マスが変わったらなぞる
    const pad = event.pointerId === 'gamepad' || Boolean(this.game.fpAim?.eyeMode); // 一人称視点も照準が中央に固定
    this.trace = { cells: [cursor], pointerId: event.pointerId, start: pad ? null : point, moved: false, fromTail: this.tailTouchKind(cursor) };
  }

  /** なぞっている途中のセルを道筋に足す（戻ったら消す。飛んだら L 字で埋める） */
  extendTrace(cursor) {
    const cells = this.trace.cells;
    const last = cells[cells.length - 1];
    if (cursor.x === last.x && cursor.z === last.z) {
      cells[cells.length - 1] = { ...last, y: cursor.y, dir: cursor.dir, snapped: cursor.snapped };
      return;
    }
    const existing = cells.findIndex((cell) => cell.x === cursor.x && cell.z === cursor.z);
    if (existing >= 0) {
      cells.length = existing + 1;
      return;
    }
    const factory = this.game.factory;
    let x = last.x;
    let z = last.z;
    const tile = this.selectedDef?.tile ?? 1;
    while (x !== cursor.x || z !== cursor.z) {
      // 長い方の軸を先に進む（2×2単位の設備は2マスずつ）
      if (Math.abs(cursor.x - x) >= Math.abs(cursor.z - z)) x += Math.sign(cursor.x - x) * Math.min(tile, Math.abs(cursor.x - x));
      else z += Math.sign(cursor.z - z) * Math.min(tile, Math.abs(cursor.z - z));
      if (x === cursor.x && z === cursor.z) cells.push(cursor);
      else cells.push({ x, z, y: this.lineFloor(this.selectedDef, x, z) + this.level });
    }
  }

  /** なぞった道筋の部品。高さが変わる所は垂直式で上り下りする */
  tracePlan() {
    const def = this.selectedDef;
    const cells = this.trace.cells;
    if ((def.kind === 'rail' || def.kind === 'truck_route') && cells.some((cell) => cell.y !== cells[0].y)) return { pieces: [], ok: false, reason: `${def.kind === 'rail' ? '線路' : 'トラック用の道'}は高さの違う所をつなげません（土台で高さをそろえてください）` };
    const dirs = cells.map((cell, index) => (index < cells.length - 1 ? dirBetween(cell, cells[index + 1]) : cell.dir ?? dirBetween(cells[index - 1], cell)));
    const pieces = def.onFloor ? this.piecesOnFloor(cells, dirs) : this.piecesOnGround(cells, dirs, cells.map((cell) => cell.y));
    this.markCorners(def, pieces);
    const rewires = this.assignPipeLinks(def, pieces);
    // 始点が搬出口に吸着していれば、その向きから出る（1区間目の向きは道筋で決まるので、そのまま）
    return { ...this.checkPieces(def, pieces), rewires };
  }

  /** 終点・候補マスからなぞった道筋を [手前, 終点, 新しいセル…] にする */
  traceTailCells(trace) {
    const tail = this.lineTail;
    const tailCell = { x: tail.x, z: tail.z, y: tail.y };
    const rest = trace.fromTail === 'tail' ? trace.cells.slice(1) : trace.cells;
    return [{ ...tail.prev }, tailCell, ...rest];
  }

  /** なぞり終わり。2セル以上なぞっていれば敷いて true */
  finishTrace() {
    const trace = this.trace;
    this.trace = null;
    if (!trace || trace.cells.length < 2) return false;
    const def = this.selectedDef;
    // 終点のベルト・青い候補マスからなぞり始めたら、終点から続けて伸ばす（終点の向きも曲げる）
    if (trace.fromTail && this.activeTail) {
      this.extendAlong(this.traceTailCells(trace));
      return true;
    }
    this.trace = trace;
    const plan = this.tracePlan();
    this.trace = null;
    if (!plan.ok) {
      this.game.hud.toast(plan.reason ?? '置けません', 'warn');
      this.refreshPreview();
      return true;
    }
    const factory = this.game.factory;
    const placed = this.placePieces(def, plan.pieces);
    this.applyPipeRewires(plan.rewires);
    this.rememberTail(def, trace.cells);
    this.game.hud.toast(`${def.name}を${plan.pieces.length}${def.onFloor ? 'マス' : '区間'}設置しました${this.lineTail ? `（${guideText(EXTEND_HINT)}）` : ''}`, 'good');
    this.warnLevelGaps(placed);
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
    return true;
  }

  /**
   * 1.0.0 E5（仕様 6.7）: ベルト・パイプの終点を覚え、終点の先の青い候補マス（前・左・右）をタップ／クリックすると、その方向へ伸ばす。
   * 2026-12-11 ユーザー: 置いてあるベルトの開いた終点をタップしても候補が出る。線路・道は対象外
   */
  rememberTail(def, cells) {
    if (!this.canExtend(def) || cells.length < 2) {
      this.lineTail = null;
      return;
    }
    const last = cells[cells.length - 1];
    const prev = cells[cells.length - 2];
    this.lineTail = { typeId: def.id, kind: def.kind, x: last.x, z: last.z, y: last.y, dir: dirBetween(prev, last), prev: { x: prev.x, z: prev.z, y: prev.y } };
  }

  /** 青い候補マスを消す */
  clearTail() {
    this.lineTail = null;
    this.refreshPreview();
  }

  /** 終点から伸ばせる設備か（1マス単位のベルト・パイプ） */
  canExtend(def) {
    return Boolean(def) && def.placement === 'line' && (def.kind === 'belt' || (def.kind === 'pipe' && !def.junction)) && (def.tile ?? 1) === 1;
  }

  /** 覚えている終点が今の選択で使えるか */
  get activeTail() {
    const tail = this.lineTail;
    const def = this.selectedDef;
    if (!tail || !this.canExtend(def) || def.kind !== tail.kind || this.removeMode || this.lineStart) return null;
    if (!this.tailBuilding(tail)) {
      this.lineTail = null; // 終点のベルトが撤去された
      return null;
    }
    return tail;
  }

  /** 終点のセルにある、同じ種類（ベルト／パイプ）の設備 */
  tailBuilding(tail) {
    for (const building of this.game.factory.buildings.values()) {
      if (building.x !== tail.x || building.z !== tail.z || (building.y ?? 0) !== tail.y) continue;
      if (this.game.data.buildings.get(building.typeId)?.kind === tail.kind) return building;
    }
    return null;
  }

  /**
   * そのセルの、置いてあるベルトの開いた終点（先に何もつながっていない平らなベルト）。
   * 入ってくる向きは、つながっている手前の設備から求める（無ければ背面から）
   */
  openBeltEndAt(cell) {
    const def = this.selectedDef;
    if (!cell || def?.kind !== 'belt' || !this.canExtend(def)) return null;
    const factory = this.game.factory;
    for (const building of factory.buildings.values()) {
      if (building.x !== cell.x || building.z !== cell.z) continue;
      const bdef = this.game.data.buildings.get(building.typeId);
      if (bdef?.kind !== 'belt' || building.shape?.lift || building.shape?.ramp || building.shape?.slope) continue;
      if ((building.y ?? 0) !== (cell.y ?? 0)) continue; // 今の高さ（地面+N）のベルトだけ
      if (factory.conveyor.dirty) factory.conveyor.rebuild();
      if ((factory.conveyor.outLinks.get(building.id) ?? []).some(Boolean)) return null;
      const ends = itemEnds(bdef, building);
      const sources = factory.conveyor.inLinks.get(building.id) ?? [];
      const slot = sources.findIndex(Boolean);
      const dIn = slot >= 0 ? ends.inputs.find((input) => input.slot === slot)?.dir ?? building.rotation : ends.inputs[0].dir;
      const y = building.y ?? 0;
      return { typeId: building.typeId, kind: 'belt', x: building.x, z: building.z, y, dir: dIn, prev: { x: building.x - DIRS[dIn].x, z: building.z - DIRS[dIn].z, y } };
    }
    return null;
  }

  /** そのセルが終点（'tail'）か、青い候補マス（'candidate'）か */
  tailTouchKind(cursor) {
    const tail = this.activeTail;
    if (!tail || !cursor) return null;
    if (cursor.x === tail.x && cursor.z === tail.z) return 'tail';
    const dx = cursor.x - tail.x;
    const dz = cursor.z - tail.z;
    if (Math.abs(dx) + Math.abs(dz) !== 1) return null;
    const dir = dirBetween({ x: 0, z: 0 }, { x: dx, z: dz });
    return dir >= 0 && dir !== opposite(tail.dir) ? 'candidate' : null;
  }

  /** 終点の先の、伸ばせるセル（前・左・右。まっすぐなら離れたセルでもよい） */
  tailExtension(cursor) {
    const tail = this.activeTail;
    const def = this.selectedDef;
    if (!tail || !cursor) return null;
    const dx = cursor.x - tail.x;
    const dz = cursor.z - tail.z;
    if ((dx !== 0) === (dz !== 0)) return null; // 斜め・同じセルは不可
    const dir = dirBetween({ x: 0, z: 0 }, { x: Math.sign(dx), z: Math.sign(dz) });
    if (dir < 0 || dir === opposite(tail.dir)) return null;
    const count = Math.abs(dx) + Math.abs(dz);
    // 離れたマスまで一気に伸ばすのは、まっすぐ前だけ（横の離れたマスは普通の設置にする）
    if (count > 24 || (count > 1 && dir !== tail.dir)) return null;
    const cells = [{ ...tail.prev }, { x: tail.x, z: tail.z, y: tail.y }];
    for (let i = 1; i <= count; i++) {
      const x = tail.x + DIRS[dir].x * i;
      const z = tail.z + DIRS[dir].z * i;
      cells.push({ x, z, y: this.lineFloor(def, x, z) + this.level });
    }
    return cells;
  }

  /** 伸ばす道筋の部品（[手前, 終点, 新しいセル…]）。新しいセルが置けるか・素材が足りるかも調べる */
  extensionPieces(cells) {
    const def = this.selectedDef;
    const dirs = cells.map((cell, index) => (index < cells.length - 1 ? dirBetween(cell, cells[index + 1]) : dirBetween(cells[index - 1], cell)));
    const pieces = this.piecesOnGround(cells, dirs, cells.map((cell) => cell.y));
    this.markCorners(def, pieces);
    // 終点のセルは置き直さない（向きを変えるだけ）。線の残りは、なぞったときと同じ判定（重なり・まとめて払えるか）
    const tail = pieces[1];
    if (dirs[0] < 0 || dirs.slice(1).some((dir) => dir < 0)) return { tail, fresh: [], ok: false, reason: '伸ばせません' };
    const checked = this.checkPieces(def, pieces.slice(2));
    return { tail: { ...tail, ok: true, cells: buildingCells(def, tail) }, fresh: checked.pieces, ok: checked.ok && checked.pieces.length > 0, reason: checked.reason };
  }

  /** 終点の先をタップしたら伸ばす。伸ばしたら（または候補マスで伸ばせなかったら）true */
  extendFromTail(cursor) {
    const cells = this.tailExtension(cursor);
    if (!cells) return false;
    const adjacent = cells.length === 3;
    const plan = this.extensionPieces(cells);
    // 候補マス以外（まっすぐ先の離れたマス）で伸ばせないときは、普通の設置として扱う
    if (!plan.ok && !adjacent) return false;
    return this.extendAlong(cells, plan);
  }

  /** [手前, 終点, 新しいセル…] の道筋で伸ばす */
  extendAlong(cells, plan = this.extensionPieces(cells)) {
    const def = this.selectedDef;
    if (!plan.ok) {
      this.game.hud.toast(plan.reason ?? '伸ばせません', 'warn');
      this.refreshPreview();
      return true;
    }
    const factory = this.game.factory;
    // 終点のベルトは向き（曲がり）だけ変える
    const tailBuilding = this.tailBuilding(this.lineTail);
    if (tailBuilding && def.kind === 'belt' && !tailBuilding.shape?.lift && !tailBuilding.shape?.ramp && !tailBuilding.shape?.slope && (tailBuilding.rotation !== plan.tail.rotation || tailBuilding.shape?.curve)) {
      factory.events.emit('building:removed', { building: tailBuilding, returned: {}, replaced: true });
      tailBuilding.rotation = plan.tail.rotation;
      delete tailBuilding.shape;
      factory.events.emit('building:placed', tailBuilding);
      factory.conveyor.markDirty?.();
    }
    const placed = this.placePieces(def, plan.fresh);
    this.rememberTail(def, cells.slice(-2));
    this.warnLevelGaps(placed);
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
    return true;
  }

  /** 伸ばせる3方向の候補マス（1マスずつ） */
  tailGhostPieces() {
    const tail = this.activeTail;
    if (!tail) return null;
    const pieces = [];
    for (const dir of [tail.dir, turn(tail.dir, 1), turn(tail.dir, -1)]) {
      const x = tail.x + DIRS[dir].x;
      const z = tail.z + DIRS[dir].z;
      const cells = this.tailExtension({ x, z, y: this.lineFloor(this.selectedDef, x, z) + this.level });
      if (!cells) continue;
      const plan = this.extensionPieces(cells);
      if (plan.ok) pieces.push(...plan.fresh);
    }
    return pieces.length ? pieces : null;
  }

  /* ------------------------------------------------------------ */
  /* ポインター                                                     */
  /* ------------------------------------------------------------ */
  onPointerMove(point) {
    if (!this.active) return;
    this.lastPointer = point;
    this.pointerStale = false;
    this.cursor = this.cursorFromScreen(point);
    // 1.0.0 E14: 指を置いてから数px動くまでは、なぞりを始めない（微小な動きで隣のマスへ敷いてしまわない）
    if (this.trace && !this.trace.moved && this.trace.start && Math.hypot(point.x - this.trace.start.x, point.y - this.trace.start.y) > 10) this.trace.moved = true;
    if (this.trace && this.cursor && (this.trace.moved || !this.trace.start)) this.extendTrace(this.cursor);
    this.refreshPreview();
  }

  /**
   * @returns {boolean} 処理した場合 true
   */
  onPointerUp(point, event) {
    if (!this.active) return false;
    const moved = event.pointerType === 'touch' && this.touchMoved;
    this.touchBefore = null;
    this.touchStart = null;
    this.touchMoved = false;
    this.lastPointer = point;
    this.pointerStale = false;
    this.cursor = this.cursorFromScreen(point);
    if (this.trace) {
      if (this.cursor && (this.trace.moved || !this.trace.start)) this.extendTrace(this.cursor);
      if (this.finishTrace()) return true;
    }
    // 1.0.0 E5: 敷いたベルトの終点の先（青い候補マス）をタップ／クリックしたら、その方向へ伸ばす
    if (!this.removeMode && event.button !== 2 && this.cursor && !this.lineStart && this.canExtend(this.selectedDef)) {
      if (this.extendFromTail(this.cursor)) return true;
      // 置いてあるベルトの開いた終点をタップ／クリックしたら、そこから伸ばす候補を出す（2026-12-11 ユーザー）
      const end = this.openBeltEndAt(this.cursor);
      if (end && !(this.lineTail && end.x === this.lineTail.x && end.z === this.lineTail.z)) {
        this.lineTail = end;
        if (!this.tailGhostPieces()) this.lineTail = null;
        else {
          this.game.hud.toast(guideText(EXTEND_HINT));
          this.refreshPreview();
          return true;
        }
      } else if (end) {
        return true; // 選んでいる終点をもう一度押した
      }
      // ほかの所を押したら候補を消して、普通の設置に戻る
      if (this.lineTail && this.activeTail) this.lineTail = null;
    }
    this.pickedForRemoval = this.pickBuilding(point);
    this.refreshPreview();
    if (!this.cursor) return true;

    const isTouch = event.pointerType === 'touch';
    if (event.button === 2) {
      if (this.cancelLine()) return true;
      this.removeAtCursor();
      return true;
    }
    // 撤去は確認を出さない（2026-12-16 ユーザー決定。液体・燃料が消えるときだけ confirmLoss で確かめる＝2026-12-24 ユーザー決定）。スマホもタップしたらすぐ撤去する（指をずらして離したときは、選ぶだけ）
    if (isTouch && this.removeMode) {
      if (moved) return true;
      this.removeAtCursor();
      return true;
    }
    // タッチ操作は「設置」ボタンで確定する
    if (isTouch) return true;
    this.confirm();
    return true;
  }

  /** 指した所にある、主人公と同じ側の物のうち、いちばん手前 */
  pickOnThisSide(point) {
    const { renderer } = this.game;
    const picked = renderer.pickObject(point.x, point.y);
    if (!picked || this.onThisSide(picked)) return picked;
    return renderer.pickObjects(point.x, point.y).find((hit) => this.onThisSide(hit)) ?? null;
  }

  pickBuilding(point) {
    const picked = this.pickOnThisSide(point);
    if (picked?.pickType !== 'building') return null;
    return this.game.factory.buildings.get(picked.buildingId) ?? null;
  }

  /** 設置または撤去を確定（タッチの「設置／撤去」ボタンからも呼ぶ） */
  confirm() {
    if (!this.cursor) {
      this.game.hud.toast(guideText('設置する場所を<kb>クリックして</kb><touch>タップして</touch><pad>照準で選んで</pad>ください'), 'warn');
      return;
    }
    if (this.removeMode) {
      this.removeAtCursor();
      return;
    }
    const def = this.selectedDef;
    if (!def) return;
    if (def.placement === 'line') {
      this.confirmLine(def);
      return;
    }
    if (def.placement === 'wire') {
      this.confirmWire(def);
      return;
    }
    if (def.placement === 'lift') {
      this.confirmLift(def);
      return;
    }
    if (def.placement === 'area' || def.placement === 'paint') {
      this.confirmArea(def);
      return;
    }
    if (def.placement === 'vehicle') {
      this.confirmVehicle(def);
      return;
    }
    if (def.placement === 'rail_wagon') {
      this.confirmWagon(def);
      return;
    }
    if (def.placement === 'rail_vehicle') {
      this.confirmTrain(def);
      return;
    }
    const y = this.cursor.y ?? 0;
    const result = this.game.factory.place(def.id, this.cursor.x, this.cursor.z, this.rotation, null, { y });
    if (!result.ok) this.game.hud.toast(result.reason, 'warn');
    else {
      const blocked = result.building ? this.game.factory.blockedPorts(result.building) : [];
      if (blocked.length) {
        const names = [...new Set(blocked.map(({ port, what }) => `${port.kind === 'fluid' ? '液体口' : port.io === 'out' ? '搬出口' : '搬入口'}の前が${what}`))];
        this.game.hud.toast(`${def.name}を設置しました。${names.join('、')}でふさがっています`, 'warn');
      } else this.game.hud.toast(`${def.name}を設置しました`, 'good');
      if (result.building) this.warnLevelGaps([result.building]);
      if (def.id === GIANT_HUB_ID) this.reportHubRestore();
    }
    this.refreshPreview();
  }

  /**
   * 斜めブロック・斜面の上る向き {x, z}（各成分 -1・0・1）。坂の形の高さの差から求める（角の斜面は斜めに上る）。
   * この向きに1マス進むごとに1段上げると、隣の坂の高い端と次の坂の低い端がそろう
   */
  rampRise(def) {
    const code = foundationSlopeCode(def, this.rotation);
    const h = (u, v) => slopeHeight(code, u, v);
    const gx = h(1, 0.5) - h(0, 0.5);
    const gz = h(0.5, 1) - h(0.5, 0);
    return { x: Math.abs(gx) > 0.2 ? Math.sign(gx) : 0, z: Math.abs(gz) > 0.2 ? Math.sign(gz) : 0 };
  }

  /** 長方形の範囲（1回目で角、2回目で反対の角）。大きすぎる範囲は切り詰める */
  areaCells() {
    const start = this.lineStart ?? this.cursor;
    const end = this.cursor;
    const tile = this.selectedDef?.tile ?? 1;
    const limit = Math.floor((this.game.data.config.build.maxAreaSide ?? 32) / tile) * tile;
    const x1 = start.x + Math.max(-limit + tile, Math.min(limit - tile, end.x - start.x));
    const z1 = start.z + Math.max(-limit + tile, Math.min(limit - tile, end.z - start.z));
    const cells = [];
    for (let x = Math.min(start.x, x1); x <= Math.max(start.x, x1); x += tile) {
      for (let z = Math.min(start.z, z1); z <= Math.max(start.z, z1); z += tile) cells.push({ x, z });
    }
    return cells;
  }

  /** 区画（tile×tile）の中で一番高い値 */
  tileTop(def, x, z, fn) {
    const tile = def.tile ?? 1;
    let top = -Infinity;
    for (let dx = 0; dx < tile; dx += 1) for (let dz = 0; dz < tile; dz += 1) top = Math.max(top, fn(x + dx, z + dz));
    return top;
  }

  /**
   * 敷く高さ: 始点の床（地形・ブロック類の上面）＋選んだ高さ。
   * 地面に置くブロック・土台は、立方体1つ分が地面の上に乗る（上面 = 地面 + 1）。
   * ブロック類の上を始点にすると、そのブロックと横に並ぶ高さになる（areaPlan が、埋まっていれば上に積む）
   */
  areaBaseY(def) {
    const factory = this.game.factory;
    const start = this.lineStart ?? this.cursor;
    if (def.kind === 'roof') return factory.roofs.defaultLevel(RoofSystem.tileCells(def, start)) + this.level;
    const block = def.kind === 'foundation' && !def.ramp && def.surface !== 'farm';
    const onFoundation = factory.foundationsAt(start.x, start.z).length > 0;
    return this.tileTop(def, start.x, start.z, (x, z) => factory.groundTop(x, z)) + this.level + (block && !onFoundation ? 1 : 0);
  }

  /** 屋根の高さ: 始点のまわりに壁も屋根も無いとき（部屋の中央から選んだときなど）は、範囲のまわりの壁に合わせる */
  roofLayer(def, cells, fallback) {
    const { roofs } = this.game.factory;
    if (roofs.restingLevel(RoofSystem.tileCells(def, this.lineStart ?? this.cursor)) !== null) return fallback;
    const around = roofs.restingLevel(cells.flatMap((cell) => RoofSystem.tileCells(def, cell)));
    return around === null ? fallback : around + this.level;
  }

  /** 範囲の各セルについて、置ける（塗れる）か */
  areaPlan(def) {
    const factory = this.game.factory;
    const tile = def.tile ?? 1;
    const start = this.lineStart ?? this.cursor;
    const cellsInArea = this.areaCells();
    let layer = this.areaBaseY(def);
    if (def.kind === 'roof') layer = this.roofLayer(def, cellsInArea, layer);
    // 範囲がすべて同じ段のブロック類で埋まっていれば、その上に1段積む（ブロックを積む感覚。2026-12-03 ユーザー指定）。
    // 空いた所があれば、始点の高さで横に広げる
    const filled = (x, z, y) => {
      const cellY = factory.foundationCellY(def, y);
      return factory.foundationsAt(x, z).some((other) => factory.foundationCellY(this.game.data.buildings.get(other.typeId), other.y ?? 0) === cellY);
    };
    if (def.kind === 'foundation' && !def.ramp) {
      while (cellsInArea.every((cell) => filled(cell.x, cell.z, layer))) layer += 1;
    }
    // 斜めブロック・斜面を並べたときは、上る向きに1枚ごとに1段ずつ上げて、つながった1本の坂にする（2026-12-03 ユーザー指定）。
    // 上る向きと直角の方向は同じ高さ（幅の広い坂）
    const rampStep = def.kind === 'foundation' && def.ramp ? this.rampRise(def) : null;
    const rise = (cell) => (rampStep ? Math.round(((cell.x - start.x) * rampStep.x + (cell.z - start.z) * rampStep.z) / tile) : 0);
    // 畑土台は地面に敷く床なので、範囲の中の高い所では地面の高さに合わせる。
    // ブロック類は立方体の段をそろえたままにして、地面と重なるマスは置けないと示す（#740）
    const followsGround = def.surface === 'farm';
    return cellsInArea.map((cell) => {
      const planned = layer + rise(cell);
      const y = def.kind === 'roof' ? layer
        : def.kind !== 'foundation' ? factory.groundLevel(cell.x, cell.z)
        : followsGround ? Math.max(planned, this.tileTop(def, cell.x, cell.z, (x, z) => factory.terrainTop(x, z))) : planned;
      // 塗装は区画（tile×tile）のどこかに平らな土台があれば塗れる
      const paintable = (x, z) => {
        const foundation = factory.foundationAtCell(x, z);
        return Boolean(foundation) && !this.game.data.buildings.get(foundation.typeId)?.ramp;
      };
      let anyPaintable = false;
      if (def.placement === 'paint') for (let dx = 0; dx < tile; dx += 1) for (let dz = 0; dz < tile; dz += 1) anyPaintable ||= paintable(cell.x + dx, cell.z + dz);
      const check = def.placement === 'paint'
        ? { ok: anyPaintable, reason: 'ブロックか土台の上だけ塗れます' }
        : factory.checkPlacement(def.id, cell.x, cell.z, this.rotation, { ignoreCost: true, y });
      const cells = [];
      for (let dx = 0; dx < tile; dx += 1) for (let dz = 0; dz < tile; dz += 1) cells.push({ x: cell.x + dx, y, z: cell.z + dz });
      return { x: cell.x, z: cell.z, y, rotation: this.rotation, shape: null, ok: check.ok, reason: check.reason, cells, buried: !check.ok && Boolean(check.buried) };
    });
  }

  /** 範囲の中の置けないマスの理由（地面との重なりを先に、あとは多い順）。全部置けるなら null */
  areaProblem(pieces) {
    const counts = new Map();
    for (const piece of pieces) if (!piece.ok && piece.reason) counts.set(piece.reason, (counts.get(piece.reason) ?? 0) + 1);
    const reasons = [...counts].sort((a, b) => b[1] - a[1]).map(([reason]) => reason);
    return reasons.find((reason) => reason.startsWith('地面と重なって')) ?? reasons[0] ?? null;
  }

  confirmArea(def) {
    if (!this.lineStart) {
      this.lineStart = { x: this.cursor.x, z: this.cursor.z, y: this.cursor.y ?? 0 };
      this.refreshPreview();
      this.game.events.emit('build:changed', null);
      return;
    }
    const factory = this.game.factory;
    const pieces = this.areaPlan(def);
    const plan = pieces.filter((piece) => piece.ok);
    let done = 0;
    if (def.placement === 'paint') {
      const tile = def.tile ?? 1;
      for (const piece of plan) {
        for (let dx = 0; dx < tile; dx += 1) {
          for (let dz = 0; dz < tile; dz += 1) {
            if (factory.paintFoundation(piece.x + dx, piece.z + dz, def.pattern, this.rotation, { dx, dz, tile })) done += 1;
          }
        }
      }
      this.game.hud.toast(done ? `${def.name}: ${done}マス塗りました` : 'ブロックか土台の上だけ塗れます', done ? 'good' : 'warn');
    } else {
      let short = false;
      for (const piece of plan) {
        // 斜めブロック・斜面は向き（上る方向）を持つ。ブロック・土台は向きなし
        const result = factory.place(def.id, piece.x, piece.z, def.ramp ? piece.rotation : 0, null, { y: piece.y });
        if (result.ok) done += 1;
        else if (result.reason?.startsWith('素材')) {
          short = true;
          break;
        }
      }
      const problem = this.areaProblem(pieces);
      const notes = [];
      if (problem) notes.push(`${pieces.length - plan.length}個は置けません: ${problem}`);
      if (short) notes.push(`${plan.length - done}個は素材不足`);
      if (!done) {
        this.game.hud.toast(problem ?? '素材が足りません', 'warn');
        // 始点を残して、高さや範囲を直せるようにする（取消・Esc でやめる）
        this.refreshPreview();
        return;
      }
      this.game.hud.toast(`${def.name}を${done}個置きました${notes.length ? `（${notes.join('、')}）` : ''}`, notes.length ? 'warn' : 'good');
    }
    this.lineStart = null;
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
  }

  /** 車両を置ける線路の上か（幅2の車両は幅2の線路） */
  railVehicleOk(def) {
    return this.game.rail.isRailWorld(this.cursor.x, this.cursor.z, def.gauge ?? 1);
  }

  /** 幅2の列車の後ろに車両を1両つなぐ（2026-12-05）。先頭車か最後尾の車両の後ろの線路をクリックする */
  confirmWagon(def) {
    const game = this.game;
    const train = game.rail.trainTailNear(this.cursor.x + 1, this.cursor.z + 1, 5);
    if (!train) {
      game.hud.toast('先頭車か最後尾の車両の近くの線路に置いてください', 'warn');
      return;
    }
    if (!game.creative && !game.factory.materials.hasAll(def.cost ?? [])) {
      game.hud.toast('素材が足りません', 'warn');
      return;
    }
    const result = game.rail.attachWagon(train, def.wagonType);
    if (!result.ok) {
      game.hud.toast(result.reason, 'warn');
      return;
    }
    if (!game.creative) for (const entry of def.cost ?? []) game.factory.materials.remove(entry.item, entry.amount);
    game.hud.toast(`${def.name}をつなぎました（${train.name}・${train.wagons.length}両）`, 'good');
    this.refreshPreview();
  }

  confirmTrain(def) {
    const game = this.game;
    if (def.gauge === 2) {
      // 列車の最後尾の近くに先頭車を建てると、後ろ向きの動力車としてつなぐ（双方向に走れるようになる。2026-12-05 ユーザー）
      const tailTrain = game.rail.trainTailNear(this.cursor.x + 1, this.cursor.z + 1, 5);
      if (tailTrain && tailTrain.power === def.power) {
        if (!game.creative && !game.factory.materials.hasAll(def.cost ?? [])) {
          game.hud.toast('素材が足りません', 'warn');
          return;
        }
        const result = game.rail.attachWagon(tailTrain, 'power');
        if (!result.ok) {
          game.hud.toast(result.reason, 'warn');
          return;
        }
        if (!game.creative) for (const entry of def.cost ?? []) game.factory.materials.remove(entry.item, entry.amount);
        game.hud.toast(`${def.name}を最後尾に後ろ向きでつなぎました（${tailTrain.name}は双方向に走れます）`, 'good');
        this.refreshPreview();
        return;
      }
      if (tailTrain && tailTrain.power !== def.power && !this.railVehicleOk(def)) {
        game.hud.toast('最後尾につなげるのは先頭車と同じ動力の車両だけです', 'warn');
        return;
      }
      if (!this.railVehicleOk(def)) {
        game.hud.toast('幅2の線路の上に置いてください', 'warn');
        return;
      }
      if (!game.creative && !game.factory.materials.hasAll(def.cost ?? [])) {
        game.hud.toast('素材が足りません', 'warn');
        return;
      }
      if (!game.creative) for (const entry of def.cost ?? []) game.factory.materials.remove(entry.item, entry.amount);
      const train = game.rail.spawn(Math.floor(this.cursor.x / 2), Math.floor(this.cursor.z / 2), null, null, { gauge: 2, power: def.power });
      game.hud.toast(`${train.name}を置きました（後ろの線路にコンテナ車・液体輸送車か客車を建ててつなぐ）`, 'good');
      this.refreshPreview();
      return;
    }
    if (!game.rail.isRail(this.cursor.x, this.cursor.z)) {
      game.hud.toast('線路の上に置いてください', 'warn');
      return;
    }
    if (!game.creative && !game.factory.materials.hasAll(def.cost ?? [])) {
      game.hud.toast('素材が足りません', 'warn');
      return;
    }
    if (!game.creative) for (const entry of def.cost ?? []) game.factory.materials.remove(entry.item, entry.amount);
    const train = game.rail.spawn(this.cursor.x, this.cursor.z, null, def.trainKind ?? 'freight');
    game.hud.toast(`${train.name}を置きました（列車の画面で走る路線を選ぶ${train.kind === 'passenger' ? '・燃料を入れる' : ''}）`, 'good');
    this.refreshPreview();
  }

  confirmVehicle(def) {
    const factory = this.game.factory;
    const check = factory.checkPlacement(def.id, this.cursor.x, this.cursor.z, this.rotation);
    if (!check.ok) {
      this.game.hud.toast(check.reason, 'warn');
      return;
    }
    if (!factory.creative) for (const entry of def.cost ?? []) this.game.factory.materials.remove(entry.item, entry.amount);
    const vehicle = this.game.vehicles.spawn(def.id, this.cursor.x, this.cursor.z, this.rotation);
    this.game.hud.toast(guideText(`${vehicle.name}を置きました（近づいて {vehicle} で運転）`), 'good');
    this.refreshPreview();
  }

  /** 電線: 1回目で始点（電柱・接続口）、2回目でつなぐ先を選ぶ。つないだら始点は解除（1.0.0 仕様 6.5: 終点が次の始点になる連鎖は廃止） */
  confirmWire(def) {
    const anchorId = this.cursor.anchorId;
    if (!this.lineStart) {
      if (!anchorId) {
        this.game.hud.toast(def.hose ? '給水口か水源かスプリンクラー（矢印）を選んでください' : '電柱か設備の接続口（矢印）を選んでください', 'warn');
        return;
      }
      this.lineStart = { x: this.cursor.x, z: this.cursor.z, y: 0, anchorId };
      this.refreshPreview();
      this.game.events.emit('build:changed', null);
      return;
    }
    if (!anchorId) {
      this.game.hud.toast(def.hose ? '給水ホースは給水口か水源かスプリンクラー（矢印）につないでください' : '電線は電柱か設備の接続口（矢印）につないでください（地面には置けません）', 'warn');
      return;
    }
    const result = this.game.factory.place(def.id, this.cursor.x, this.cursor.z, 0, null, { ends: [this.lineStart.anchorId, anchorId] });
    if (!result.ok) {
      this.game.hud.toast(result.reason, 'warn');
      return;
    }
    this.game.hud.toast(`${def.name}をつなぎました`, 'good');
    this.lineStart = null;
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
  }

  /**
   * コンベアリフトの設置計画（2026-12-03 ユーザー「底部の高さと上部の高さを指定しておく」）。
   * 1回目で底（入口）の高さ、2回目で上（出口）の高さを決める。2回目を底より低くすると下りのリフト（1回目が入口）。
   * 背面から入り、正面へ出る（R で向き）。
   */
  liftPlan(def) {
    const start = this.lineStart;
    if (!start) {
      // 底を決める前: 底の高さに1段のリフトを仮に表示する
      const piece = { x: this.cursor.x, z: this.cursor.z, y: this.cursor.y ?? 0, rotation: this.rotation, shape: { lift: 1 } };
      const plan = this.checkPieces(def, [piece]);
      return { ...plan, pieces: plan.pieces.map((entry) => ({ ...entry, cells: entry.cells.slice(0, 1) })) };
    }
    const h = (this.cursor.y ?? 0) - start.y;
    const piece = { x: start.x, z: start.z, y: start.y, rotation: this.rotation, shape: { lift: h || 1 } };
    const plan = this.checkPieces(def, [piece]);
    if (!h) return { ...plan, ok: false, reason: '上の高さを底と違う高さにしてください（高さのボタンで選ぶ）' };
    return plan;
  }

  confirmLift(def) {
    if (!this.lineStart) {
      const plan = this.liftPlan(def);
      if (!plan.ok && !plan.reason?.startsWith('素材')) {
        this.game.hud.toast(plan.reason ?? 'ここには置けません', 'warn');
        return;
      }
      this.lineStart = { x: this.cursor.x, z: this.cursor.z, y: this.cursor.y ?? 0 };
      this.game.hud.toast(`底の高さを 地面+${this.level} に決めました。高さを上の段に変えてもう一度決定してください`);
      this.refreshPreview();
      this.game.events.emit('build:changed', null);
      return;
    }
    const plan = this.liftPlan(def);
    if (!plan.ok) {
      this.game.hud.toast(plan.reason ?? '置けません', 'warn');
      return;
    }
    const [piece] = plan.pieces;
    const result = this.game.factory.place(def.id, piece.x, piece.z, piece.rotation, null, { y: piece.y, shape: piece.shape });
    if (!result.ok) {
      this.game.hud.toast(result.reason, 'warn');
      return;
    }
    this.game.hud.toast(`${def.name}（${piece.shape.lift > 0 ? '上り' : '下り'}${Math.abs(piece.shape.lift)}段）を設置しました`, 'good');
    this.lineStart = null;
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
  }

  confirmLine(def) {
    // カーブ中のベルトは1マスの角をそのまま置く（始点・終点を2回決めなくてよい）
    if (!this.lineStart && this.curveMode && this.canCurve) {
      const plan = this.computeLinePlan();
      if (!plan?.ok) {
        this.game.hud.toast(plan?.reason ?? '置けません', 'warn');
        return;
      }
      const placed = this.placePieces(def, plan.pieces);
      this.game.hud.toast(`${def.name}（カーブ）を設置しました`, 'good');
      this.warnLevelGaps(placed);
      this.refreshPreview();
      this.game.events.emit('build:changed', null);
      return;
    }
    if (!this.lineStart) {
      this.lineStart = { x: this.cursor.x, z: this.cursor.z, y: this.cursor.y, dir: this.cursor.dir };
      this.refreshPreview();
      this.game.events.emit('build:changed', null);
      return;
    }
    const plan = this.computeLinePlan();
    if (!plan.ok) {
      this.game.hud.toast(plan.reason ?? '置けません', 'warn');
      return;
    }
    const placed = this.placePieces(def, plan.pieces);
    this.applyPipeRewires(plan.rewires);
    this.game.hud.toast(`${def.name}を${plan.pieces.length}${def.onFloor ? 'マス' : '区間'}設置しました`, 'good');
    this.warnLevelGaps(placed);
    if (plan.pieces.length >= 2) this.rememberTail(def, plan.pieces.map((piece) => ({ x: piece.x, z: piece.z, y: piece.y })));
    this.lineStart = null;
    this.refreshPreview();
    this.game.events.emit('build:changed', null);
  }

  /** 選んだ高さ（removeLevel）で、指した所にある物 { pickType, … }。手前の物に隠れていても、その段の物だけを選ぶ */
  pickAtRemoveLevel() {
    const { factory, renderer } = this.game;
    const level = this.removeLevel;
    const nearLevel = (position) => Math.round(position.y - factory.terrainTop(Math.floor(position.x), Math.floor(position.z))) === level;
    const isTarget = (picked) => {
      if (picked.pickType === 'building') {
        const building = factory.buildings.get(picked.buildingId);
        return Boolean(building) && factory.isAtLevel(building, level);
      }
      return (picked.pickType === 'vehicle' || picked.pickType === 'train') && renderer.movingPositions(picked).some(nearLevel);
    };
    const hits = this.pickPoint ? renderer.pickObjects(this.pickPoint.x, this.pickPoint.y).filter((picked) => this.onThisSide(picked) && isTarget(picked)) : [];
    // 土台は床なので、同じ段に設備があれば設備を先にする
    const isFoundation = (picked) => picked.pickType === 'building' && this.game.data.buildings.get(factory.buildings.get(picked.buildingId).typeId).kind === 'foundation';
    const solid = hits.find((picked) => !isFoundation(picked));
    if (solid) return solid;
    const id = this.idAtRemoveLevel() ?? hits[0]?.buildingId;
    return id ? { pickType: 'building', buildingId: id } : null;
  }

  /** 画面から直接選べない物（線路・道・土台・細い壁など）を、カーソルのマスから探す */
  idAtRemoveLevel() {
    if (!this.cursor?.raw) return null;
    const factory = this.game.factory;
    const x = Math.floor(this.cursor.raw.x);
    const z = Math.floor(this.cursor.raw.z);
    const atLevel = (id) => {
      const building = id ? factory.buildings.get(id) : null;
      return Boolean(building) && factory.isAtLevel(building, this.removeLevel);
    };
    const isFloor = (id) => this.game.data.buildings.get(factory.buildings.get(id).typeId).kind === 'foundation';
    const y = factory.terrainTop(x, z) + this.removeLevel;
    const cells = [factory.space.get(x, y, z), this.removeLevel === 0 ? factory.space.get(x, factory.terrainLevel(x, z), z) : null, factory.grid.get(x, z)?.refId];
    const found = cells.find((id) => atLevel(id) && !isFloor(id));
    if (found) return found;
    const wallId = factory.walls.wallNear(this.cursor.raw.x, this.cursor.raw.z, { maxDistance: 0.3, level: y });
    if (atLevel(wallId)) return wallId;
    const roof = factory.roofs.at(x, z).find((entry) => atLevel(entry.id));
    if (roof) return roof.id;
    return factory.foundationsAt(x, z).find((building) => atLevel(building.id))?.id ?? null;
  }

  removeAtCursor() {
    // 車両は回収する（積み荷のコンテナは持ち運びに回る）
    const byLevel = this.picksRemoveLevel;
    const picked = byLevel ? this.pickAtRemoveLevel() : this.pickPoint ? this.pickOnThisSide(this.pickPoint) : null;
    if (picked?.pickType === 'train') {
      const train = this.game.rail.trains.get(picked.trainId);
      if (train) {
        const defs = train.gauge === 2
          ? [this.game.data.buildings.get(`loco_${train.power}`), ...train.wagons.map((wagon) => this.game.data.buildings.get(wagon.type === 'power' ? `loco_${train.power}` : `wagon_${wagon.type}`))]
          : [this.game.data.buildings.get(train.kind === 'passenger' ? 'passenger_train' : 'locomotive')];
        const contents = [train.fuel, train.fluidFuel, ...train.wagons.map((wagon) => wagon.fluid)];
        this.confirmLoss(train.name, '回収', contents, () => {
          if (this.game.riding === train.id) this.game.exitTrain?.(true);
          if (!this.game.rail.remove(train.id)) return;
          if (!this.game.creative) this.game.panels.giveBack(defs.flatMap((def) => def?.cost ?? []));
          this.game.audio?.play('remove');
          this.game.hud.toast(`${train.name}を回収しました（積んでいたコンテナは持ち運びに回しました）`, 'good');
        });
        return;
      }
    }
    if (picked?.pickType === 'vehicle') {
      const vehicle = this.game.vehicles.vehicles.get(picked.vehicleId);
      if (vehicle) {
        const def = this.game.data.buildings.get(vehicle.typeId);
        this.confirmLoss(vehicle.name, '回収', [vehicle.fuel, vehicle.tank], () => {
          if (!this.game.vehicles.collect(vehicle.id)) return;
          if (!this.game.creative) this.game.panels.giveBack(def.cost);
          this.game.audio?.play('remove');
          this.game.hud.toast(`${vehicle.name}を回収しました`, 'good');
        });
        return;
      }
    }
    let building = byLevel ? this.game.factory.buildings.get(picked?.buildingId) : this.pickedForRemoval ?? this.buildingAtCursor();
    this.pickedForRemoval = null;
    if (!byLevel && !building && this.cursor?.raw) building = this.game.factory.foundationAtCell(Math.floor(this.cursor.raw.x), Math.floor(this.cursor.raw.z));
    if (!building) {
      this.game.hud.toast(byLevel ? `地面+${this.removeLevel} の高さには、撤去できる設備がありません` : '撤去できる設備がありません', 'warn');
      return;
    }
    if (!this.game.factory.canRemove(building)) {
      this.game.hud.toast('この設備は撤去できません', 'warn');
      return;
    }
    const def = this.game.data.buildings.get(building.typeId);
    const core = this.game.factory.buildings.get(building.hubId) ?? building;
    if (core.typeId === GIANT_HUB_ID) {
      this.confirmLoss('Hub', '撤去', this.game.factory.giantHub.fluidsInside(), () => this.removeGiantHub(core));
      return;
    }
    this.confirmLoss(def.name, '撤去', [building.fluidStore], () => this.removeBuilding(building, def));
  }

  /**
   * 液体・燃料が消える撤去と回収だけ、先に確かめる（仕様 #712）。消える物が無ければ、今までどおりすぐ行う（2026-12-16 ユーザー決定）
   * @param {string} name 撤去する物の名前
   * @param {'撤去'|'回収'} verb
   * @param {Array<{ item: string, amount: number } | null | undefined>} contents 一緒に消える中身
   */
  confirmLoss(name, verb, contents, run) {
    const lost = this.game.panels.lossText(contents);
    if (!lost) {
      run();
      return;
    }
    this.game.panels.confirm({
      title: `${name}を${verb}しますか？`,
      text: `${lost}が消えます。元には戻せません。`,
      confirm: `${verb}する`,
      onConfirm: () => {
        run();
        this.refreshPreview();
      },
    });
  }

  /** 建て直した Hub に、前に置いていた設備がどれだけ戻ったか */
  reportHubRestore() {
    const { placed, left } = this.game.factory.giantHub.lastRestore ?? {};
    if (placed) this.game.hud.toast(`前に置いていた設備を${placed}台、元の位置に建てました`, 'good');
    if (left) this.game.hud.toast(`あと${left}台は、素材を持って Hub の「納品」の画面から戻せます`);
  }

  /** 巨大Hubを丸ごと撤去する。空いた床の設備の素材と中身は、出口の前のチェストに入る */
  removeGiantHub(core) {
    const { factory, hud } = this.game;
    const { giantHub } = factory;
    if (!factory.remove(core.id)) {
      hud.toast(factory.lastRemoveError ?? '撤去できませんでした', 'warn');
      return;
    }
    const { guests, chest } = giantHub.lastDismantle;
    hud.toast(`Hubを撤去しました（${this.game.creative ? '' : '部品一式は持ち物へ。'}保管したアイテムは残っています）`, 'good');
    if (chest) hud.toast(`中に置いていた設備${guests ? `${guests}台` : ''}の素材と中身は、出口の前のチェストに入れました`, 'good');
    if (giantHub.record.length) hud.toast('設備の位置と向きを記録しました。Hubを建て直すと、素材を持っている分だけ元の位置に建ちます');
    this.refreshPreview();
  }

  removeBuilding(building, def) {
    // 持ち物に入りきらずに失われた物を集める（一緒に外れた電線の分も含む）
    const lost = new Map();
    const stop = this.game.events.on('building:removed', ({ returned }) => {
      if (!Array.isArray(returned)) return;
      for (const entry of returned) if (entry.lost > 0) lost.set(entry.item, (lost.get(entry.item) ?? 0) + entry.lost);
    });
    const removed = this.game.factory.remove(building.id);
    stop();
    if (!removed) {
      this.game.hud.toast(this.game.factory.lastRemoveError ?? '撤去できませんでした', 'warn');
      return;
    }
    if (lost.size) this.game.hud.toast(`持ち物に入りきらず、${this.game.panels.lossText([...lost].map(([item, amount]) => ({ item, amount })))}が失われました`, 'warn');
    if (def.kind === 'container') this.game.hud.toast(`${def.name}を中身ごと回収しました（持ち運び中 ${this.game.factory.carriedContainers.length} 個。置くとそのまま倉庫になります）`, 'good');
    else this.game.hud.toast(`${def.name}を撤去しました（${this.game.creative ? '中身は返却' : '素材と中身は返却'}${lost.size ? '。入りきらない分を除く' : ''}）`, 'good');
    this.refreshPreview();
  }

  /** 撤去モードで赤く示す設備 */
  removalPreview() {
    if (this.picksRemoveLevel) return this.game.factory.buildings.get(this.pickAtRemoveLevel()?.buildingId) ?? null;
    return this.buildingAtCursor() ?? (this.cursor.raw ? this.game.factory.foundationAtCell(Math.floor(this.cursor.raw.x), Math.floor(this.cursor.raw.z)) : null);
  }

  buildingAtCursor() {
    if (this.pickPoint) {
      const picked = this.pickBuilding(this.pickPoint);
      if (picked) return picked;
    }
    if (!this.cursor?.raw) return null;
    // 線路・トラック用の道など画面から直接選べない物は、セルから探す。
    // 高さ0だけを見ると、段の上（地形・土台の上）に置いた物が見つからない（2026-12-03 道・線路が撤去できない不具合）
    const factory = this.game.factory;
    const x = Math.floor(this.cursor.raw.x);
    const z = Math.floor(this.cursor.raw.z);
    // 見えている屋根は下の物を覆っているので、先に選ぶ
    const roof = this.game.renderer.visibleRoofAt(factory.roofs.at(x, z));
    if (roof) return factory.buildings.get(roof.id) ?? null;
    // 高い所の物も見つける（2026-12-17 Issue #34「高さ判定が出来ていない」）: 選んでいる高さ・地面を先に、無ければ上から順に探す
    const ground = factory.groundLevel(x, z);
    const terrain = factory.terrainLevel(x, z);
    const levels = new Set([this.cursor.y ?? ground, ground, terrain, 0]);
    for (let y = terrain + factory.buildConfig.maxLevel + 4; y >= Math.min(terrain, 0); y -= 1) levels.add(y);
    for (const y of levels) {
      const id = factory.space.get(x, y, z);
      if (id && factory.buildings.has(id)) return factory.buildings.get(id);
    }
    const refId = factory.grid.get(x, z)?.refId;
    const onGrid = refId ? factory.buildings.get(refId) : null;
    if (onGrid && this.game.data.buildings.get(onGrid.typeId)?.kind !== 'foundation') return onGrid;
    // 壁はマスの縁にあってマスを占有しないので、カーソルに近い縁から探す（2026-12-17 Issue #34 壁が撤去できない）。
    // 画面で壁を直接押せなかったとき（細い・低い壁の横、コントローラーのマス単位のカーソル、視点を動かした後のタッチ）
    const wallId = factory.walls.wallNear(this.cursor.raw.x, this.cursor.raw.z);
    return wallId ? factory.buildings.get(wallId) ?? null : null;
  }

  refreshPreview() {
    const renderer = this.game.renderer;
    // ベルトを伸ばせる方向の青い候補マス（なぞっている間は出さない）
    const candidates = this.active && !this.trace && this.selectedDef?.placement === 'line' ? this.tailGhostPieces() : null;
    renderer.showExtendCandidates?.(candidates);
    // 電線を引くモードでは、つなげる所（設備の接続口・電柱）を矢印で示す
    const wireMode = this.active && !this.removeMode && this.selectedDef?.placement === 'wire';
    renderer.showWireAnchors(wireMode ? this.wireAnchorPoints() : null);
    if (!wireMode || !this.lineStart) {
      renderer.showWireRange(null);
      this.wireInfo = null;
    }
    renderer.setBuildLevel(this.active && this.usesLevel ? this.level : null);
    if (this.active && this.cursor && this.picksRemoveLevel) renderer.updateGridPatch(this.cursor.x, this.cursor.z, this.removeLevel, (x, z) => this.game.factory.terrainTop(x, z));
    else if (this.active && this.cursor) renderer.updateGridPatch(this.cursor.x, this.cursor.z, this.usesLevel && !['foundation', 'roof'].includes(this.selectedDef?.kind) ? this.level : 0);
    if (!this.active || !this.cursor) {
      renderer.hideGhost();
      renderer.showRemoveHighlight(null);
      renderer.showBadCells(null);
      return;
    }
    if (this.removeMode) {
      renderer.showBadCells(null);
      renderer.hideGhost();
      renderer.showRemoveHighlight(this.removalPreview());
      return;
    }
    renderer.showRemoveHighlight(null);
    renderer.showBadCells(null);
    const def = this.selectedDef;
    if (!def) {
      renderer.hideGhost();
      return;
    }
    if (def.placement === 'vertex') {
      const check = this.game.factory.checkPlacement(def.id, this.cursor.x, this.cursor.z, 0);
      this.lastCheck = check;
      const base = this.game.factory.vertexLevel(this.cursor.x, this.cursor.z);
      renderer.showWireGhost({ x: this.cursor.x, y: base, z: this.cursor.z }, { x: this.cursor.x, y: base + 1.7, z: this.cursor.z }, check.ok);
      return;
    }
    if (def.placement === 'wire') {
      const factory = this.game.factory;
      const pointOf = (id) => {
        const building = id ? factory.buildings.get(id) : null;
        return building ? connectorPoint(this.game.data.buildings.get(building.typeId), building) : null;
      };
      if (this.lineStart && !factory.buildings.has(this.lineStart.anchorId)) this.lineStart = null;
      const from = pointOf(this.lineStart?.anchorId);
      const hover = pointOf(this.cursor.anchorId);
      const raw = this.cursor.raw;
      const ground = raw ? { x: raw.x, y: factory.surfaceHeight(raw.x, raw.z) + 0.1, z: raw.z } : null;
      let check;
      const max = lineMaxLength(def, this.game.data.config);
      if (!this.lineStart) {
        check = hover ? { ok: true } : { ok: false, reason: def.hose ? '給水口か水源かスプリンクラー（矢印）から引いてください' : '電柱か設備の接続口（矢印）から引いてください' };
        renderer.showWireGhost(hover ?? ground, null, check.ok, def.hose);
        this.wireInfo = null;
      } else {
        check = factory.checkPlacement(def.id, this.cursor.x, this.cursor.z, 0, { ends: [this.lineStart.anchorId, this.cursor.anchorId] });
        const to = hover ?? ground;
        renderer.showWireGhost(from, to, check.ok, def.hose);
        // 電線の長さの表示（2026-12-16 ユーザー決定「距離表示と届く範囲の色表示の両方」）。worldOverlay が終点の横に出す
        this.wireInfo = from && to ? { to, length: wireLength([from, to]), max, ok: check.ok } : null;
      }
      // 届く範囲: 始点を中心に最大の長さの輪を地面に出し、矢印を届く（緑）／届かない（赤）で色分けする
      renderer.showWireRange(from ? { x: from.x, y: from.y, z: from.z, radius: max } : null);
      this.lastCheck = check;
      return;
    }
    if (def.placement === 'area' || def.placement === 'paint') {
      const pieces = this.areaPlan(def);
      this.lastCheck = { ok: pieces.some((piece) => piece.ok), reason: this.areaProblem(pieces) };
      const cube = def.kind === 'foundation' && def.surface !== 'farm' ? (def.ramp ? 'ramp' : 'block') : null;
      renderer.showLineGhost(pieces, true, Boolean(this.lineStart), { arrows: (def.placement === 'paint' || Boolean(def.ramp)) && pieces.length <= 64, flat: true, cube, corner: def.ramp === 'outer' || def.ramp === 'inner' });
      return;
    }
    if (def.placement === 'lift') {
      this.plan = this.liftPlan(def);
      renderer.showLineGhost(this.plan.pieces, this.plan.ok, Boolean(this.lineStart), { arrows: true });
      this.lastCheck = this.plan;
      return;
    }
    if (def.placement === 'line' && !this.trace && candidates) {
      const extension = this.cursor && !this.pointerIsTouch ? this.tailExtension(this.cursor) : null;
      const plan = extension ? this.extensionPieces(extension) : null;
      if (plan && (plan.ok || extension.length === 3)) {
        renderer.showLineGhost([plan.tail, ...plan.fresh], plan.ok, true, { arrows: true });
        this.lastCheck = { ok: plan.ok, reason: plan.reason };
        return;
      }
      // タッチは候補マスだけ見せる（タップした所に普通のプレビューを出さない）。終点の上でも出さない
      if (this.pointerIsTouch || this.tailTouchKind(this.cursor) === 'tail') {
        renderer.hideLineGhost();
        if (renderer.ghost) renderer.ghost.isVisible = false;
        this.lastCheck = { ok: true };
        return;
      }
    }
    if (def.placement === 'line' && this.trace?.fromTail && this.trace.cells.length >= 2 && this.activeTail) {
      const plan = this.extensionPieces(this.traceTailCells(this.trace));
      renderer.showLineGhost([plan.tail, ...plan.fresh], plan.ok, true, { arrows: true });
      this.lastCheck = { ok: plan.ok, reason: plan.reason };
      return;
    }
    if (def.placement === 'line') {
      this.plan = this.trace?.cells.length >= 2 ? this.tracePlan() : this.computeLinePlan();
      renderer.showLineGhost(this.plan?.pieces ?? [], this.plan?.ok ?? false, Boolean(this.lineStart), { arrows: !def.tile && !def.onFloor, flat: def.kind === 'signal_wire' });
      this.lastCheck = this.plan;
      return;
    }
    if (def.placement === 'rail_vehicle' || def.placement === 'rail_wagon') {
      const ok = def.placement === 'rail_wagon'
        ? Boolean(this.game.rail.trainTailNear(this.cursor.x + 1, this.cursor.z + 1, 5))
        : (def.gauge === 2 && this.game.rail.trainTailNear(this.cursor.x + 1, this.cursor.z + 1, 5)?.power === def.power) || this.railVehicleOk(def);
      this.lastCheck = { ok };
      const gauge = def.gauge ?? 1;
      const level = this.game.rail.railLevelGauge?.(this.cursor.x + gauge / 2, this.cursor.z + gauge / 2, gauge) ?? this.game.rail.railLevel(this.cursor.x + 0.5, this.cursor.z + 0.5);
      renderer.showGhost(def, this.cursor.x, this.cursor.z, this.rotation, ok, level);
      return;
    }
    const y = this.cursor.y ?? 0;
    const check = this.game.factory.checkPlacement(def.id, this.cursor.x, this.cursor.z, this.rotation, { y });
    this.lastCheck = check;
    renderer.showBadCells(check.bad ?? null, check.y ?? y); // 巨大Hub: 建てられないマスを赤く示す
    // 上書き設置はパイプ・ベルトの向きにそろえて表示する
    renderer.showGhost(def, this.cursor.x, this.cursor.z, check.rotation ?? this.rotation, check.ok, check.y ?? y);
  }

  /** 毎フレーム: カメラの移動（建築中はプレイヤーではなく視点を動かす） */
  updateFrame(deltaSeconds, moveVector) {
    if (!this.active) return;
    const rig = this.game.cameraRig;
    const speed = 12 * (rig.zoom / 14);
    const forward = rig.groundForward();
    const right = rig.groundRight();
    this.focus.x += (forward.x * moveVector.y + right.x * moveVector.x) * speed * deltaSeconds;
    this.focus.z += (forward.z * moveVector.y + right.z * moveVector.x) * speed * deltaSeconds;
    const world = this.game.worldConfig;
    if (!world.endless) { // 無限ワールドには端が無い
      this.focus.x = Math.min(world.sizeX, Math.max(0, this.focus.x));
      this.focus.z = Math.min(world.sizeZ, Math.max(0, this.focus.z));
    }
    this.focus.y = this.game.factory.groundLevel(Math.floor(this.focus.x), Math.floor(this.focus.z));
    rig.follow(this.focus);

    // カメラが動いたらプレビューも追従させる（マウスが止まっていても）。
    // タッチはスティックで視点を動かしても、タップ・なぞりで決めた設置先をそのまま残す
    if (moveVector.x !== 0 || moveVector.y !== 0) {
      if (this.pointerIsTouch) this.pointerStale = true;
      else if (this.lastPointer) {
        this.cursor = this.cursorFromScreen(this.lastPointer);
        this.refreshPreview();
      }
    }
  }
}

/** 外から呼ばれる操作は、主人公のいる側（地上か洞窟）の床で計算する */
const ENTRY_POINTS = [
  'enter', 'setCategory', 'select', 'rotate', 'toggleRemoveMode', 'toggleSlice', 'changeLevel', 'toggleLiftMode', 'cycleCurveMode', 'cancelLine',
  'beginTouch', 'moveTouch', 'abortTouch', 'onPointerDown', 'onPointerMove', 'onPointerUp', 'confirm', 'updateFrame',
  'clearTail', 'tailTouchKind', 'extendFromTail', 'cursorFromGround', 'refreshPreview', 'recomputeCursor',
];
for (const name of ENTRY_POINTS) {
  const method = BuildMode.prototype[name];
  BuildMode.prototype[name] = function inSameLayer(...args) {
    return this.inLayer(() => method.apply(this, args));
  };
}

export { localToWorldCell };
