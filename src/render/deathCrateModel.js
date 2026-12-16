/**
 * deathCrateModel.js
 * 落とし物ボックス（倒れた場所に残る箱。systems/deathCrate.js）のモデル。
 * 無骨な金属の小箱に橙の発光帯と、遠くからでも見える細い光の柱。ベルトの口は無い。
 * 規格: ルートは占有範囲（1×1）の中心・床の高さ。
 */
import { ModelKit } from './modelKit.js';
import { PALETTE } from './models.js';
import { buildSiteModel } from './siteModels.js';
import SITE_MODELS from '../../assets/site/vehicleModelData.js';

const { TransformNode, MeshBuilder, StandardMaterial, Color3 } = BABYLON;

export function buildDeathCrateModel(scene) {
  const root = new TransformNode('death_crate_root', scene);
  // 2026-12-16: 箱は素材サイト（Free Game 3D Assets、CC0）の補給ケース。tools/site-models で変換
  if (SITE_MODELS.models.death_crate) {
    const box = buildSiteModel(scene, SITE_MODELS, 'death_crate');
    box.parent = root;
  } else {
    const kit = new ModelKit(scene, 'death_crate');
    // 台座と本体（少し小さめの箱）
    kit.chamferBox(PALETTE.concreteDark, 0.8, 0.05, 0.7, 0.08, 0, 0, 0);
    kit.chamferBox(PALETTE.frame, 0.7, 0.42, 0.56, 0.08, 0, 0.05, 0);
    // ふた（少し張り出す）と留め具
    kit.chamferBox(PALETTE.frameLight, 0.76, 0.1, 0.62, 0.08, 0, 0.47, 0);
    kit.box(PALETTE.steel, 0.12, 0.14, 0.04, 0, 0.34, -0.3);
    // 角の補強と取っ手
    for (const sx of [-1, 1]) {
      kit.box(PALETTE.steel, 0.05, 0.44, 0.05, sx * 0.34, 0.05, -0.27);
      kit.box(PALETTE.steel, 0.05, 0.44, 0.05, sx * 0.34, 0.05, 0.27);
      kit.box(PALETTE.rubber, 0.04, 0.06, 0.22, sx * 0.37, 0.32, 0);
    }
    kit.hazardStripe(0.6, 0.06, 0.03, 0, 0.16, -0.29, 'x', 4);
    kit.build(root);
  }

  // 発光する帯と光の柱（遠くからでも見つけられるように）
  const glow = new StandardMaterial('death_crate_glow', scene);
  const orange = Color3.FromHexString('#ff8a2e');
  glow.diffuseColor = orange;
  glow.emissiveColor = orange;
  glow.specularColor = Color3.Black();
  glow.disableLighting = true;
  const band = MeshBuilder.CreateBox('death_crate_band', { width: 0.78, height: 0.03, depth: 0.64 }, scene);
  band.material = glow;
  band.position.y = 0.455;
  if (SITE_MODELS.models.death_crate) {
    // 素材の箱（幅0.8・高さ0.51・奥行0.55）のふたの継ぎ目に合わせる
    band.scaling.set(1.03, 1, 0.9);
    band.position.y = 0.43;
  }
  band.parent = root;
  band.metadata = { noShadow: true };

  const beamMaterial = new StandardMaterial('death_crate_beam', scene);
  beamMaterial.diffuseColor = orange;
  beamMaterial.emissiveColor = orange;
  beamMaterial.specularColor = Color3.Black();
  beamMaterial.disableLighting = true;
  beamMaterial.alpha = 0.3;
  const beam = MeshBuilder.CreateCylinder('death_crate_beam', { height: 6, diameterTop: 0.06, diameterBottom: 0.16, tessellation: 8 }, scene);
  beam.material = beamMaterial;
  beam.position.y = 0.57 + 3;
  beam.parent = root;
  beam.isPickable = false;
  beam.metadata = { noShadow: true };

  // 光らせ方は固定（まとめ描き＝インスタンスにするため animate は持たない）
  return { root };
}
