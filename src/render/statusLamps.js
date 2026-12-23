/**
 * statusLamps.js
 * 設備の「状態ランプ」（2026-11-27 ユーザーの参考画像から）。
 *
 * 目的は、見下ろしたときに流れの状態がひと目でわかること（DESIGN.md / コンセプト: 詰まり・不足・余りが読める）。
 * - ランプ: 動作中=緑、待ち（材料が来ない・燃料はあるが負荷なし）=橙、停止（電気が来ない・出口が満杯・燃料切れ）=赤（ゆっくり明滅）
 * ランプは設備の正面の右の角に立てる「信号塔」の上に付ける（モデルの形に左右されず、どの設備でも同じ場所で読める）
 *
 * 描画負荷（仕様24-2）: ランプと柱はそれぞれ色ごとに1メッシュの thin instance。
 * 位置の計算は 0.1 秒ごと（毎フレームではない）。
 */
import { footprintCenter } from '../world/buildGrid.js';
import { DIRS } from '../world/directions.js';

const { MeshBuilder, StandardMaterial, Color3 } = BABYLON;

export const LAMP_COLORS = {
  run: '#5fe08a',
  wait: '#f0a33a',
  stop: '#ff4a3d',
};

/**
 * 設備の状態: 'run'=動作中 / 'wait'=待ち / 'stop'=停止（ランプを出さない設備は null）。
 * 世界の状態ランプと「工場を見渡す」画面（src/ui/overview.js）は、必ずこの同じ判定を使う
 */
export function machineState(building, def) {
  if (def.generatorMW) {
    const fueled = (building.fuelEnergy ?? 0) > 0 || (building.fuel?.amount ?? 0) > 0 || (building.fluidIn?.amount ?? 0) > 1e-6;
    if (!fueled) return 'stop';
    return (building.generating ?? 0) > 0.01 ? 'run' : 'wait';
  }
  if (!def.powerMW) return null;
  if (building.running) return 'run';
  if (building.wantsPower && !building.powered) return 'stop';
  if (building.blockReason === 'full') return 'stop';
  return 'wait';
}

export class StatusLamps {
  constructor(scene, gameData) {
    this.data = gameData;
    this.lamps = {};
    for (const [state, hex] of Object.entries(LAMP_COLORS)) {
      const mesh = MeshBuilder.CreateBox(`status_lamp_${state}`, { width: 0.24, height: 0.2, depth: 0.24 }, scene);
      const material = new StandardMaterial(`status_lamp_${state}_mat`, scene);
      material.diffuseColor = Color3.Black();
      material.emissiveColor = Color3.FromHexString(hex);
      material.disableLighting = true;
      mesh.material = material;
      mesh.isPickable = false;
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
      mesh.thinInstanceCount = 0;
      this.lamps[state] = { mesh, material, base: Color3.FromHexString(hex), buffer: null, capacity: 0 };
    }
    // 信号塔の柱（設備の正面の角に立てる）
    this.pole = MeshBuilder.CreateBox('status_pole', { width: 0.08, height: 1, depth: 0.08 }, scene);
    const poleMaterial = new StandardMaterial('status_pole_mat', scene);
    poleMaterial.diffuseColor = Color3.FromHexString('#2b3036');
    poleMaterial.specularColor = new Color3(0.1, 0.1, 0.1);
    this.pole.material = poleMaterial;
    this.pole.isPickable = false;
    this.pole.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
    this.pole.thinInstanceCount = 0;
    this.poleLamp = { mesh: this.pole, buffer: null, capacity: 0 };
    this.timer = 0;
  }

  /** 設備の状態 → ランプの色（ランプを出さない設備は null） */
  stateOf(building, def) {
    return machineState(building, def);
  }

  update(deltaSeconds, buildings) {
    // 停止中のランプはゆっくり明滅させる（注意を引く必要があるものだけが自分から動く）
    const blink = 0.6 + 0.4 * Math.abs(Math.sin(performance.now() / 420));
    const stop = this.lamps.stop;
    stop.material.emissiveColor.copyFromFloats(stop.base.r * blink, stop.base.g * blink, stop.base.b * blink);

    this.timer -= deltaSeconds;
    if (this.timer > 0) return;
    this.timer = 0.1;

    const lists = { run: [], wait: [], stop: [] };
    const poles = [];
    for (const building of buildings) {
      const def = this.data.buildings.get(building.typeId);
      if (!def || (!def.powerMW && !def.generatorMW) || def.railPower) continue;
      const state = this.stateOf(building, def);
      if (!state) continue;
      // 正面の右の角（設備の外周の少し内側）に信号塔を立てる
      const rotation = building.rotation ?? 0;
      const center = footprintCenter(building.x, building.z, def.size, rotation);
      const front = DIRS[rotation % 4];
      const right = DIRS[(rotation + 3) % 4];
      const fx = def.size.depth / 2 - 0.16;
      const rx = def.size.width / 2 - 0.16;
      const x = center.x + front.x * fx + right.x * rx;
      const z = center.z + front.z * fx + right.z * rx;
      const base = building.y ?? 0;
      const height = (def.size.height ?? 1) + 0.25;
      poles.push({ x, y: base + height / 2, z, sy: height });
      lists[state].push({ x, y: base + height + 0.1, z });
    }

    for (const [state, list] of Object.entries(lists)) this.writeLamps(this.lamps[state], list);
    this.writeLamps(this.poleLamp, poles);
  }

  writeLamps(lamp, list) {
    if (list.length > lamp.capacity) {
      lamp.capacity = Math.max(16, list.length * 2);
      lamp.buffer = new Float32Array(lamp.capacity * 16);
      lamp.mesh.thinInstanceSetBuffer('matrix', lamp.buffer, 16, false);
    }
    list.forEach((entry, index) => {
      lamp.buffer.set([1, 0, 0, 0, 0, entry.sy ?? 1, 0, 0, 0, 0, 1, 0, entry.x, entry.y, entry.z, 1], index * 16);
    });
    lamp.mesh.thinInstanceCount = list.length;
    if (list.length) lamp.mesh.thinInstanceBufferUpdated('matrix');
  }
}

/**
 * トラックの停車位置の白い斜線の枠（参考画像の 5。2026-11-27）。
 * トラックターミナルの横の、トラック用の道の区画（2×2）に地面の模様として出す。
 */
export class StopMarkings {
  constructor(scene) {
    const size = 128;
    const texture = new BABYLON.DynamicTexture('stop_marking_tex', { width: size, height: size }, scene, true);
    texture.hasAlpha = true;
    const ctx = texture.getContext();
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(236, 240, 242, 0.92)';
    ctx.lineWidth = 7;
    ctx.strokeRect(8, 8, size - 16, size - 16);
    // 枠の中の斜線
    ctx.save();
    ctx.beginPath();
    ctx.rect(8, 8, size - 16, size - 16);
    ctx.clip();
    ctx.lineWidth = 6;
    for (let k = -size; k < size * 2; k += 26) {
      ctx.beginPath();
      ctx.moveTo(k, size);
      ctx.lineTo(k + size, 0);
      ctx.stroke();
    }
    ctx.restore();
    texture.update(false);
    const material = new StandardMaterial('stop_marking_mat', scene);
    material.diffuseTexture = texture;
    material.useAlphaFromDiffuseTexture = true;
    material.emissiveColor = new Color3(0.55, 0.57, 0.58);
    material.specularColor = Color3.Black();
    material.backFaceCulling = false;
    this.mesh = MeshBuilder.CreateGround('stop_marking', { width: 1.84, height: 1.84 }, scene);
    this.mesh.material = material;
    this.mesh.isPickable = false;
    this.mesh.thinInstanceSetBuffer('matrix', new Float32Array(16), 16, false);
    this.mesh.thinInstanceCount = 0;
    this.capacity = 0;
    this.signature = '';
  }

  /** @param {Array<{x:number, y:number, z:number}>} tiles 区画の左上のセルと高さ */
  update(tiles, tileSize = 2) {
    const signature = tiles.map((tile) => `${tile.x},${tile.z},${tile.y}`).join('|');
    if (signature === this.signature) return;
    this.signature = signature;
    if (tiles.length > this.capacity) {
      this.capacity = Math.max(8, tiles.length * 2);
      this.buffer = new Float32Array(this.capacity * 16);
      this.mesh.thinInstanceSetBuffer('matrix', this.buffer, 16, false);
    }
    tiles.forEach((tile, index) => {
      this.buffer.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tile.x + tileSize / 2, tile.y + 0.075, tile.z + tileSize / 2, 1], index * 16);
    });
    this.mesh.thinInstanceCount = tiles.length;
    if (tiles.length) this.mesh.thinInstanceBufferUpdated('matrix');
  }
}
