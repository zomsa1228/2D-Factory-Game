/**
 * loreSites.js
 * 1.0.0 段階7b（仕様13.1）: 記録の在りか（ロアの断片）の見た目。
 * - pod: 前任者の着陸船の残骸（傾いて半分埋まったカプセル）
 * - stone: 遺跡の石碑と、中で光が揺れる結晶
 * - wreck: 機械（RAW）の残骸
 * - memo: 地面に落ちた記録端末のケース
 * まだ読んでいない在りかには薄い光の柱を立てる（遠くから見つけられるように）。読んだら柱を消して少し暗くする。
 * プレイヤーの近く（VIEW_RADIUS）の在りかだけ作り、離れたら捨てる。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;

const VIEW_RADIUS = 160;
const CHECK_SECONDS = 0.5;

function glow(scene, name, hex, alpha = 1) {
  const material = new StandardMaterial(name, scene);
  const color = Color3.FromHexString(hex);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = color;
  material.disableLighting = true;
  if (alpha < 1) {
    material.alpha = alpha;
    material.backFaceCulling = false;
  }
  return material;
}

export class LoreSiteRenderer {
  constructor(scene, heightAt) {
    this.scene = scene;
    this.heightAt = heightAt;
    this.models = new Map(); // id → { root, beam, crystal, site, y }
    this.timer = 0;
    this.time = 0;
    this.found = new Set();
    this.materials = {
      crystal: glow(scene, 'lore_crystal', '#7fe8ff'),
      crystalDim: glow(scene, 'lore_crystal_dim', '#2f6a78'),
      beam: glow(scene, 'lore_beam', '#7fe8ff', 0.22),
      screen: glow(scene, 'lore_screen', '#ffb36b'),
    };
  }

  /** 在りかの一覧と、読んだかどうか */
  setSites(sites, isFound) {
    this.sites = sites;
    this.isFound = isFound;
    for (const entry of this.models.values()) entry.root.dispose(false, false);
    this.models.clear();
    this.timer = 0;
  }

  markFound(id) {
    const entry = this.models.get(id);
    if (!entry) return;
    this.applyFound(entry, true);
  }

  applyFound(entry, found) {
    entry.found = found;
    if (entry.beam) entry.beam.setEnabled(!found);
    if (entry.crystal) entry.crystal.material = found ? this.materials.crystalDim : this.materials.crystal;
  }

  build(site) {
    const scene = this.scene;
    const root = new TransformNode(`lore_${site.id}`, scene);
    const kit = new ModelKit(scene, `lore_${site.look}`);
    let crystal = null;
    const rot = ((site.x * 13.7 + site.z * 7.3) % 6.28);
    if (site.look === 'pod') {
      // 傾いて半分埋まった着陸船。脚が1本折れている
      const body = new TransformNode('lore_pod_body', scene);
      body.parent = root;
      body.rotation.set(0.5, rot, 0.3);
      body.position.y = -0.3;
      const podKit = new ModelKit(scene, 'lore_pod');
      podKit.cylinder(PALETTE.helmet, 1.6, 1.4, 1.0, 0, 0, 0, { tessellation: 8 });
      podKit.cylinder(PALETTE.panelShade, 0.2, 1.5, 1.5, 0, 0.4, 0, { tessellation: 8 });
      podKit.cylinder(PALETTE.orange, 0.12, 0.98, 0.9, 0, 1.6, 0, { tessellation: 8 });
      podKit.box(PALETTE.visor, 0.36, 0.26, 0.08, 0, 1.1, -0.5);
      podKit.box(PALETTE.frame, 0.1, 0.9, 0.1, 0.6, -0.4, 0.3, { rz: 0.5 });
      podKit.box(PALETTE.frame, 0.1, 0.4, 0.1, -0.6, -0.1, 0.3, { rz: -1.2 });
      podKit.box(PALETTE.rubber, 0.5, 0.06, 0.5, 0, 1.72, 0);
      podKit.build(body);
      kit.blob(PALETTE.rockDark, 0.5, 0.9, 0.1, -0.6);
      kit.blob(PALETTE.rock, 0.35, -0.8, 0.05, 0.5);
      crystal = MeshBuilder.CreateBox('lore_pod_light', { width: 0.22, height: 0.22, depth: 0.08 }, scene);
      crystal.parent = body;
      crystal.position.set(0, 1.1, -0.55);
    } else if (site.look === 'wreck') {
      // 機械の残骸: 胴体・ちぎれた腕・頭の光
      kit.chamferBox(PALETTE.frame, 1.3, 0.8, 0.9, 0.2, 0, -0.1, 0, { ry: rot, rz: 0.25 });
      kit.chamferBox(PALETTE.frameLight, 0.9, 0.3, 0.7, 0.12, 0.1, 0.62, 0.05, { ry: rot, rz: 0.25 });
      kit.box(PALETTE.steel, 0.2, 1.4, 0.2, 1.1, 0, 0.4, { rz: 1.2, ry: rot });
      kit.box(PALETTE.steel, 0.16, 0.9, 0.16, -1.0, 0, -0.5, { rz: -1.0, ry: rot + 0.6 });
      kit.box(PALETTE.rubber, 0.5, 0.5, 0.5, -0.3, 0, 0.9, { ry: rot + 0.4, rx: 0.4 });
      kit.blob(PALETTE.rockDark, 0.45, 0.9, 0.1, -0.7);
      crystal = MeshBuilder.CreateBox('lore_wreck_eye', { width: 0.34, height: 0.1, depth: 0.1 }, scene);
      crystal.parent = root;
      crystal.position.set(-0.3, 0.42, 0.62);
      crystal.rotation.set(0.4, rot + 0.4, 0);
    } else if (site.look === 'memo') {
      kit.chamferBox(PALETTE.frame, 0.9, 0.28, 0.6, 0.08, 0, 0, 0, { ry: rot });
      kit.box(PALETTE.orange, 0.92, 0.06, 0.62, 0, 0.28, 0, { ry: rot });
      kit.blob(PALETTE.rock, 0.4, 0.8, 0.05, 0.3);
      kit.blob(PALETTE.rockDark, 0.3, -0.7, 0.05, -0.2);
      crystal = MeshBuilder.CreateBox('lore_memo_screen', { width: 0.5, height: 0.02, depth: 0.32 }, scene);
      crystal.parent = root;
      crystal.position.set(0, 0.35, 0);
      crystal.rotation.y = rot;
      crystal.metadata = { screen: true };
    } else {
      // 遺跡の石碑: 傾いた石板2枚と、宙に浮く結晶
      kit.box(PALETTE.rockDark, 2.2, 0.25, 1.6, 0, 0, 0, { ry: rot });
      kit.box(PALETTE.rock, 0.9, 2.2, 0.35, -0.5, 0.2, 0, { ry: rot, rz: 0.12 });
      kit.box(PALETTE.rock, 0.7, 1.4, 0.3, 0.6, 0.2, 0.2, { ry: rot + 0.3, rz: -0.2 });
      kit.box('#cfd8d6', 0.6, 0.04, 0.02, -0.5, 1.6, -0.19, { ry: rot, rz: 0.12 }); // 刻まれた線
      kit.box('#cfd8d6', 0.4, 0.04, 0.02, -0.5, 1.3, -0.19, { ry: rot, rz: 0.12 });
      kit.blob(PALETTE.moss, 0.4, 0.9, 0.2, -0.6);
      crystal = MeshBuilder.CreatePolyhedron('lore_crystal', { type: 1, size: 0.28 }, scene);
      crystal.parent = root;
      crystal.position.set(0.1, 2.0, -0.4);
      crystal.scaling.y = 1.7;
      crystal.metadata = { spin: true };
    }
    const body = kit.build(root);
    const meshes = root.getChildMeshes(false);
    if (crystal) {
      crystal.material = crystal.metadata?.screen ? this.materials.screen : this.materials.crystal;
      crystal.metadata = { ...(crystal.metadata ?? {}), noShadow: true };
    }
    for (const mesh of meshes.concat(crystal ? [crystal] : [])) {
      mesh.metadata = { ...(mesh.metadata ?? {}), pickType: 'lore', loreId: site.id };
      mesh.isPickable = true;
      mesh.receiveShadows = true;
    }
    void body;
    const beam = MeshBuilder.CreateCylinder(`lore_beam_${site.id}`, { height: 26, diameterTop: 0.15, diameterBottom: 0.7, tessellation: 8, cap: 0 }, scene);
    beam.material = this.materials.beam;
    beam.parent = root;
    beam.position.y = 13;
    beam.isPickable = false;
    beam.metadata = { noShadow: true };
    return { root, beam, crystal, site, y: null, found: false };
  }

  update(dt, position) {
    this.time += dt;
    if (!this.sites) return;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = CHECK_SECONDS;
      const keep = new Set();
      for (const site of this.sites) {
        const distance = Math.hypot(site.x - position.x, site.z - position.z);
        if (distance > VIEW_RADIUS) continue;
        keep.add(site.id);
        let entry = this.models.get(site.id);
        if (!entry) {
          entry = this.build(site);
          this.models.set(site.id, entry);
          this.applyFound(entry, this.isFound?.(site.id) ?? false);
        }
        // 地形のチャンクが後から来ることがあるので、高さは毎回見直す
        const y = this.heightAt?.(site.x, site.z) ?? 0;
        if (entry.y !== y) {
          entry.y = y;
          entry.root.position.set(site.x, y, site.z);
        }
      }
      for (const [id, entry] of this.models) {
        if (keep.has(id)) continue;
        entry.root.dispose(false, false);
        this.models.delete(id);
      }
    }
    // 結晶の揺れと光の柱の脈動
    const pulse = 0.16 + Math.sin(this.time * 2.2) * 0.06;
    this.materials.beam.alpha = pulse;
    for (const entry of this.models.values()) {
      if (entry.crystal?.metadata?.spin) {
        entry.crystal.rotation.y += dt * (entry.found ? 0.2 : 0.9);
        entry.crystal.position.y = 2.0 + Math.sin(this.time * 1.6 + entry.site.x) * (entry.found ? 0.02 : 0.08);
      }
    }
  }

  dispose() {
    for (const entry of this.models.values()) entry.root.dispose(false, false);
    this.models.clear();
  }
}
