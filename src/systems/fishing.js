/**
 * fishing.js
 * 釣り（1.0.0 仕様 9.5）。釣り竿を持って水辺で「使う」と浮きを投げ、しばらくして浮きが沈んだ瞬間に
 * もう一度「使う」と魚が釣れる。早すぎると何も掛からず、遅すぎると逃げられる。
 * - 釣れるのは海・海辺・川の水だけ（湿地の池では釣れない）。
 * - 待ち時間 2〜7秒、沈んでいる（押せば釣れる）時間 0.9秒（仮値）。
 */
const { MeshBuilder, StandardMaterial, Color3 } = BABYLON;

const FISHABLE_BIOMES = new Set(['sea', 'sea_shallow', 'sea_open', 'seaside']);
const BITE_WINDOW = 0.9;

export class Fishing {
  constructor(game) {
    this.game = game;
    this.state = null; // { x, z, y, phase: 'wait'|'bite', until, biteUntil }
    this.bobber = null;
  }

  /** 投げられる水のマス（自分の周り range マス以内で、向いている側を優先） */
  findWater(range) {
    const game = this.game;
    const terrain = game.factory.terrain;
    if (!terrain?.isLake) return { cell: null };
    const p = game.player.position;
    const forward = game.cameraRig.groundForward();
    let best = null;
    let wetlandOnly = false;
    let otherWater = false; // 魚のいない水（丸い池など）
    const r = Math.ceil(range);
    for (let dx = -r; dx <= r; dx += 1) {
      for (let dz = -r; dz <= r; dz += 1) {
        const x = Math.floor(p.x) + dx;
        const z = Math.floor(p.z) + dz;
        const distance = Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z);
        if (distance > range || distance < 1.2) continue;
        if (!terrain.isLake(x, z)) continue;
        if (terrain.biomeAt(x, z)?.id === 'wetland') {
          wetlandOnly = true;
          continue;
        }
        if (!this.fishable(x, z)) {
          otherWater = true;
          continue;
        }
        // 向いている方向に近いほど、また遠すぎないほど良い
        const facing = ((x + 0.5 - p.x) * forward.x + (z + 0.5 - p.z) * forward.z) / distance;
        const score = facing * 2 - Math.abs(distance - range * 0.6) * 0.3;
        if (!best || score > best.score) best = { x, z, score };
      }
    }
    if (best) return { cell: best };
    // 近くに水が無ければ理由も返さない（何も出さない。仕様 #833）
    if (wetlandOnly) return { cell: null, reason: '湿地の池には魚がいません（海・海辺・川で釣れます）' };
    return { cell: null, reason: otherWater ? '近くに釣りができる水がありません（海・海辺・川）' : undefined };
  }

  /** 釣れる水か（海・海辺・川。湿地の池と丸い池は釣れない） */
  fishable(x, z) {
    const biome = this.game.factory.terrain.biomeAt(x, z);
    if (biome?.id === 'wetland') return false;
    return !biome || FISHABLE_BIOMES.has(biome.id) || this.isRiverish(x, z);
  }

  /** 海・海辺以外の水: 細長く続いていれば川とみなす（池は丸い） */
  isRiverish(x, z) {
    const terrain = this.game.factory.terrain;
    let water = 0;
    for (let dx = -3; dx <= 3; dx += 1) for (let dz = -3; dz <= 3; dz += 1) if (terrain.isLake(x + dx, z + dz)) water += 1;
    return water < 30; // 7×7 の多くが水なら広い池
  }

  /** 「使う」 */
  use(equip) {
    const game = this.game;
    const now = performance.now() / 1000;
    if (this.state) {
      const state = this.state;
      this.reelIn();
      if (state.phase === 'bite' && now <= state.biteUntil) {
        const added = game.inventory.add('fish', 1);
        game.audio?.play('pickup');
        game.hud.toast(added ? '魚が釣れました' : '持ち物がいっぱいで魚を逃がしました', added ? 'good' : 'warn');
      } else if (state.phase === 'bite') game.hud.toast('逃げられました', 'warn');
      else game.hud.toast('まだ掛かっていません。浮きが沈んだら引きます', 'warn');
      return;
    }
    const { cell, reason } = this.findWater(equip.range ?? 6);
    if (!cell) {
      if (reason) game.hud.toast(reason, 'warn');
      return;
    }
    const y = game.factory.surfaceHeight?.(cell.x, cell.z) ?? 0;
    this.state = { x: cell.x + 0.5, z: cell.z + 0.5, y, phase: 'wait', until: now + 2 + Math.random() * 5, biteUntil: 0 };
    game.player.faceTowards?.(Math.atan2(cell.x + 0.5 - game.player.position.x, cell.z + 0.5 - game.player.position.z) + Math.PI, 1.5);
    game.events?.emit('fishing:cast', { x: this.state.x, z: this.state.z });
    this.showBobber(true);
  }

  reelIn() {
    this.state = null;
    this.showBobber(false);
  }

  showBobber(on) {
    if (!this.bobber) {
      const scene = this.game.renderer.scene;
      const bobber = MeshBuilder.CreateSphere('fishing_bobber', { diameter: 0.28, segments: 8 }, scene);
      const material = new StandardMaterial('fishing_bobber_mat', scene);
      material.diffuseColor = Color3.FromHexString('#e3622c');
      material.emissiveColor = Color3.FromHexString('#5a2010');
      bobber.material = material;
      bobber.isPickable = false;
      this.bobber = bobber;
    }
    this.bobber.setEnabled(on);
  }

  /** 毎フレーム */
  update() {
    const state = this.state;
    if (!state) return;
    const game = this.game;
    const now = performance.now() / 1000;
    const entry = game.hotbar.selectedEntry;
    const holding = game.hotbar.equipOf(entry)?.type === 'fishing';
    const far = Math.hypot(state.x - game.player.position.x, state.z - game.player.position.z) > 10;
    if (!holding || far || game.buildMode.active || game.driving || game.riding) {
      this.reelIn();
      return;
    }
    if (state.phase === 'wait' && now >= state.until) {
      state.phase = 'bite';
      state.biteUntil = now + BITE_WINDOW;
      game.audio?.play('hubCount');
      game.events?.emit('fishing:bite', { x: state.x, z: state.z });
      game.cameraRig.shake?.(0.4);
    } else if (state.phase === 'bite' && now > state.biteUntil) {
      // 逃げられたら、また待つ（引くまで続けられる）
      state.phase = 'wait';
      state.until = now + 2 + Math.random() * 5;
    }
    const sink = state.phase === 'bite' ? -0.18 : 0;
    this.bobber.position.set(state.x, state.y + 0.08 + sink + Math.sin(now * 3) * 0.03, state.z);
  }
}
