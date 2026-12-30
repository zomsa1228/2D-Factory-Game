/**
 * ironSights.js — 銃ごとのアイアンサイト（照門・照星）の位置（2026-12-25 ユーザー「銃は何もついてない状態がアイアンサイトになるように」）。
 * パックの銃の形を1丁ずつ測って決めた。値は銃の座標（mm、原点 = 握り、+Z = 銃口）。左右の位置はどの銃も銃口の真上。
 * [照門 [前後, 高さ, 'model'|'build', 形], 照星 [前後, 高さ, 'model'|'build']]
 * - 高さ: 照門は狙うときに目を置く所（輪は穴の中心、切り欠きは両肩の上端）、照星は柱の先
 * - model = 銃のモデルに付いている物をそのまま使う。build = モデルに無い、または弾・取っ手で隠れるので fpOptics が作る
 * - foot = モデルの照門を使い、浮いて見えないよう銃との間に足を作る
 * - 形: aperture（輪）・notch（切り欠き）・pistol（拳銃の切り欠き）
 * 元からスコープの載った銃は入れない（スコープを覗く）。
 */
const IRON_SIGHTS = {
  gun_west_volcanic_pistol: [[43.0, 89.6, 'model', 'pistol'], [311.0, 91.8, 'model']],
  gun_hist_mauser_c96: [[85.0, 105.0, 'build', 'pistol'], [268.0, 90.4, 'model']],
  gun_hist_luger_p08: [[-26.0, 87.1, 'model', 'pistol'], [171.0, 82.6, 'model']],
  gun_pistol_m1911a1: [[-29.0, 90.7, 'model', 'pistol'], [151.0, 92.1, 'model']],
  gun_hist_nambu_type14: [[-17.0, 95.0, 'model', 'pistol'], [166.0, 95.0, 'model']],
  gun_pistol_glock_17: [[-32.0, 85.6, 'model', 'pistol'], [142.0, 85.6, 'model']],
  gun_pistol_desert_eagle_50: [[-23.0, 98.9, 'model', 'pistol'], [193.0, 99.2, 'model']],
  gun_pistol_sig_p226: [[-11.0, 94.0, 'model', 'pistol'], [157.0, 94.0, 'model']],
  gun_pistol_beretta_m92fs: [[-20.0, 89.9, 'model', 'pistol'], [151.0, 90.9, 'model']],
  gun_pistol_hk_usp_tactical: [[-23.0, 95.5, 'model', 'pistol'], [139.0, 95.5, 'model']],
  gun_pistol_fn_fiveseven: [[-17.0, 91.6, 'model', 'pistol'], [139.0, 91.6, 'model']],
  gun_west_colt_walker_1847: [[128.0, 109.0, 'build', 'pistol'], [333.0, 107.5, 'model']],
  gun_west_remington_1858: [[47.0, 97.0, 'model', 'pistol'], [298.0, 102.9, 'model']],
  gun_west_buntline_special: [[45.0, 105.7, 'model', 'notch'], [385.0, 113.1, 'model']],
  gun_rev_sw_model29_44: [[28.0, 107.9, 'model', 'pistol'], [245.0, 107.0, 'model']],
  gun_rev_colt_python_357: [[25.0, 101.9, 'model', 'pistol'], [240.0, 102.5, 'model']],
  gun_rev_manurhin_mr73: [[52.0, 97.7, 'model', 'pistol'], [244.0, 98.0, 'model']],
  gun_rev_sw_model500: [[34.0, 113.8, 'model', 'pistol'], [289.0, 114.1, 'model']],
  gun_mp_skorpion_vz61: [[-37.0, 118.3, 'model', 'notch'], [192.0, 118.5, 'model']],
  gun_mp_micro_uzi: [[-40.0, 113.0, 'model', 'aperture'], [103.0, 116.3, 'model']],
  gun_mp_glock_18c: [[-18.0, 95.3, 'model', 'pistol'], [158.0, 92.7, 'model']],
  gun_ww2_thompson_m1928: [[-48.0, 135.0, 'build', 'notch'], [532.0, 128.0, 'model']],
  gun_ww2_mp40: [[64.0, 127.8, 'model', 'notch'], [436.0, 122.0, 'model']],
  gun_ww2_ppsh41: [[90.0, 108.1, 'model', 'notch'], [530.0, 107.1, 'model']],
  gun_smg_imi_uzi: [[-92.0, 117.3, 'model', 'aperture'], [175.0, 118.0, 'model']],
  gun_smg_hk_mp5a3: [[-29.0, 123.0, 'model', 'aperture'], [343.0, 123.7, 'model']],
  gun_bullpup_fn_p90: [[45.0, 183.0, 'build', 'aperture'], [115.0, 183.0, 'build']],
  gun_smg_hk_mp7a1: [[-48.0, 115.3, 'foot', 'aperture'], [220.0, 115.7, 'model']],
  gun_smg_kriss_vector: [[-35.0, 130.0, 'model', 'aperture'], [253.0, 130.3, 'model']],
  gun_smg_cz_scorpion_evo3: [[-35.0, 138.5, 'model', 'notch'], [300.0, 136.8, 'model']],
  gun_smg_sig_mpx: [[9.0, 125.2, 'model', 'notch'], [303.0, 123.7, 'model']],
  gun_ww2_m1_carbine: [[28.0, 132.6, 'model', 'aperture'], [565.0, 130.6, 'model']],
  gun_rifle_m4a1_sopmod: [[1.0, 168.2, 'model', 'aperture'], [388.0, 169.8, 'model']],
  gun_rifle_ak47_akm: [[190.0, 161.1, 'model', 'notch'], [520.0, 168.5, 'model']],
  gun_dmr_vss_vintorez: [[355.0, 146.6, 'model', 'notch'], [610.0, 146.6, 'model']],
  gun_rifle_sig_sg550: [[3.0, 153.7, 'model', 'aperture'], [428.0, 156.2, 'model']],
  gun_rifle_ak74m: [[196.0, 151.8, 'model', 'notch'], [568.0, 149.8, 'model']],
  gun_rifle_hk416d: [[27.0, 169.3, 'model', 'aperture'], [370.0, 171.0, 'model']],
  gun_rifle_scar_l_mk16: [[-44.0, 175.2, 'model', 'aperture'], [391.0, 174.9, 'model']],
  gun_bullpup_steyr_aug: [[-72.0, 173.0, 'model', 'notch'], [218.0, 170.3, 'model']],
  gun_bullpup_famas_f1: [[-150.0, 183.1, 'model', 'notch'], [207.0, 180.8, 'model']],
  gun_bullpup_qbz95: [[-80.0, 188.0, 'build', 'notch'], [229.0, 169.6, 'model']],
  gun_bullpup_iwi_tavor_x95: [[-148.0, 170.0, 'model', 'notch'], [230.0, 167.3, 'model']],
  gun_dmr_fn_fal: [[-56.0, 128.0, 'model', 'aperture'], [499.0, 128.0, 'model']],
  gun_dmr_hk_g3a3: [[33.0, 150.8, 'model', 'notch'], [493.0, 143.4, 'model']],
  gun_dmr_scar_h_mk17: [[-8.0, 172.2, 'model', 'aperture'], [361.0, 169.8, 'model']],
  gun_ww2_m1_garand: [[49.0, 116.7, 'model', 'aperture'], [778.0, 116.3, 'model']],
  gun_ww2_kar98k: [[255.0, 109.1, 'model', 'notch'], [785.0, 97.6, 'model']],
  gun_ww2_arisaka_type99: [[292.0, 90.3, 'model', 'notch'], [800.0, 88.0, 'model']],
  gun_sg_coach_sawed_off: [[145.0, 93.5, 'model', 'notch'], [455.0, 93.5, 'build']],
  gun_sg_aa12_auto: [[-18.0, 177.0, 'model', 'notch'], [432.0, 173.0, 'model']],
  gun_sg_franchi_spas12: [[73.0, 169.3, 'model', 'aperture'], [601.0, 170.6, 'model']],
  gun_sg_mossberg_590a1: [[112.0, 127.0, 'model', 'aperture'], [700.0, 129.0, 'model']],
  gun_sg_saiga_12k: [[178.0, 163.5, 'model', 'notch'], [436.0, 166.5, 'build']],
  gun_sg_benelli_m4: [[60.0, 151.7, 'model', 'aperture'], [640.0, 154.3, 'model']],
  gun_lmg_mg42: [[60.0, 164.0, 'model', 'notch'], [690.0, 169.0, 'model']],
  gun_lmg_pkm: [[112.0, 180.2, 'model', 'notch'], [673.0, 165.5, 'model']],
  gun_lmg_rpk74_drum: [[148.0, 166.0, 'model', 'notch'], [604.0, 168.3, 'model']],
  gun_lmg_m249_saw: [[8.0, 195.0, 'build', 'notch'], [493.0, 161.3, 'model']],
  gun_lmg_m60e4: [[-20.0, 213.0, 'build', 'notch'], [541.0, 177.3, 'model']],
  gun_west_henry_1860: [[299.0, 70.1, 'model', 'notch'], [808.0, 61.8, 'model']],
  gun_west_spencer_1860: [[306.0, 65.8, 'model', 'notch'], [695.0, 61.5, 'model']],
  gun_west_winchester_1873: [[350.0, 81.5, 'model', 'notch'], [762.0, 66.5, 'model']],
  gun_west_sharps_1874: [[1.0, 75.2, 'model', 'aperture'], [931.0, 56.6, 'model']],
};

/** 銃の照門・照星 { rear: [z, y, 種類, 形], front: [z, y, 種類] }（m）。表に無ければ null */
export function ironSightsOf(model) {
  const entry = IRON_SIGHTS[model];
  if (!entry) return null;
  const [rear, front] = entry.map(([z, y, ...rest]) => [z / 1000, y / 1000, ...rest]);
  return { rear, front, measured: true };
}
