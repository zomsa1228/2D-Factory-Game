#!/usr/bin/env python3
"""
gen-guns.py — 銃・弾薬・アタッチメント（銃の全面入れ替え 2026-12-16）のアイテムとレシピを
data/items/items.json と data/recipes/recipes.json に書き込む。何度実行しても同じ結果になる。

使い方: python3 tools/gen-guns.py
- 銃は72丁（仕様書「銃-全面入替-総合仕様.md」の採用武器表の65丁＋黒色火薬系の新しい7丁）。見た目は素材パックの銃
  （assets/guns/arsenal/、tools/build-arsenal.mjs で作る）。equip.model はパックの銃のID。
- 研究所はまだ無いので、銃・弾・アタッチメントは全部最初から作れる（2026-12-16「銃は一旦全開放」。recipe.phase を付けない）。
- 前からある16丁（M38 など）はアイテムIDと名前をそのまま使う（セーブ互換）。新しい銃の名前は元の銃の名前のまま（後で全部変える前提）。
- 数値: ダメージ・レート・マガジンは仕様書の表。反動・腰撃ち精度・精度は前の16丁の値（同じ銃はそのまま、新しい銃は種類ごとの基準を
  ダメージで少し増減した仮値）。射程・装填秒数は仮値。
- 材料は GUN_PARTS（アイテムツリーどおり）。銃の部品（バレル・ボルト・フレーム）と鉄管・鋼鉄のロッドもここで書き込む。
- 弾は7種（黒色火薬弾・ライフル弾・SMG弾・ハンドガン弾・散弾・スナイパー弾・LMG弾）。DMRの種類と DMR弾は廃止。
"""
import json
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
ITEMS = os.path.join(ROOT, 'data', 'items', 'items.json')
RECIPES = os.path.join(ROOT, 'data', 'recipes', 'recipes.json')

OLD_ITEMS = {'pistol', 'rifle', 'shotgun', 'bullet', 'shell', 'smokeless_powder'}
OLD_RECIPES = {'craft_pistol', 'craft_rifle', 'craft_shotgun', 'bullet', 'shell', 'craft_bullet', 'craft_shell',
               'smokeless_powder', 'craft_smokeless_powder'}

# ---- 弾薬（7種） ----
# (id, 名前, 色, 火薬の種類, 火薬の数, 鉄のロッド, できる数, アイコンにするパックの弾)
# 無煙火薬の弾は、火薬＋弾頭（鉛）＋薬莢（真鍮）。弾頭と薬莢は、できる弾と同じ数を使う（2026-12-24）。
# 鉄のロッドは黒色火薬弾だけが使う
AMMO = [
    ('ammo_blackpowder', '黒色火薬弾', '#8a6a3a', 'black_powder', 1, 1, 8, 'ammo_44_40_winchester'),
    ('ammo_rifle', 'ライフル弾', '#d6b04a', 'smokeless_powder', 1, 1, 10, 'ammo_556x45mm_nato'),
    ('ammo_smg', 'SMG弾', '#e0c070', 'smokeless_powder', 1, 1, 14, 'ammo_9x19mm_parabellum'),
    ('ammo_handgun', 'ハンドガン弾', '#e6cf8a', 'smokeless_powder', 1, 1, 12, 'ammo_45_acp'),
    ('ammo_shotgun', '散弾', '#c8463c', 'smokeless_powder', 2, 1, 5, 'ammo_12_gauge_00_buckshot'),
    ('ammo_sniper', 'スナイパー弾', '#a87428', 'smokeless_powder', 2, 1, 5, 'ammo_338_lapua_magnum'),
    ('ammo_lmg', 'LMG弾', '#b89040', 'smokeless_powder', 2, 1, 20, 'ammo_762x51mm_nato'),
]

# ---- 銃の種類 ----
# id: (名前, 弾, 射程, 構えの基準 [反動縦, 反動横, 腰撃ち, 精度], 基準ダメージ, 付けられる個数, 色)
CLASSES = {
    'pistol': ('ピストル', 'ammo_handgun', 22, [1.3, 14, 54, 50], 27, 2, '#2c2f33'),
    'revolver': ('リボルバー', 'ammo_handgun', 26, [5.0, 12, 54, 26], 60, 2, '#3b3530'),
    'mp': ('マシンピストル', 'ammo_smg', 18, [0.7, 36, 50, 24], 24, 2, '#2c2f33'),
    'smg': ('SMG', 'ammo_smg', 24, [0.6, 31.7, 47, 30], 25, 3, '#2f3338'),
    'carbine': ('カービン', 'ammo_rifle', 30, [0.7, 34, 45, 30], 26, 3, '#3a3f44'),
    'ar': ('アサルトライフル', 'ammo_rifle', 34, [0.7, 30, 43, 40], 26, 3, '#3c4248'),
    'bullpup': ('ブルパップ', 'ammo_rifle', 34, [0.68, 28, 44, 40], 24, 3, '#3c4248'),
    'heavy_ar': ('重AR', 'ammo_rifle', 38, [1.0, 30, 40, 21], 35, 3, '#8a7350'),
    'sniper': ('スナイパー', 'ammo_sniper', 80, [1.5, 10, 34, 100], 100, 3, '#4a4f38'),
    'bolt': ('ボルトアクション', 'ammo_sniper', 70, [1.4, 10, 34, 92], 95, 3, '#4a3a2c'),
    'shotgun': ('ショットガン', 'ammo_shotgun', 14, [2.7, 13, 40, 10], 110, 2, '#3d3a36'),
    'lmg': ('LMG', 'ammo_lmg', 40, [0.95, 40, 35, 25], 28, 3, '#3a3d33'),
    'lever': ('レバーアクション', 'ammo_blackpowder', 34, [1.5, 10, 45, 60], 40, 2, '#5a4630'),
    'rifle': ('単発ライフル', 'ammo_blackpowder', 70, [2.2, 8, 34, 90], 100, 2, '#5a4630'),
}
# 黒色火薬の銃は種類にかかわらず黒色火薬弾
BLACKPOWDER = 'ammo_blackpowder'

STYLE_NAME = {'mag': 'マガジン交換', 'mag_ak': 'マガジン交換（AK式）', 'bolt_mag': 'ボルト＋マガジン', 'clip': 'クリップ',
              'tube_pump': 'ポンプ＋1発ずつ', 'tube_semi': '1発ずつ（セミオート）', 'break': '中折れ（2発）',
              'cylinder': 'シリンダー（1発ずつ）', 'gate': 'ゲート（1発ずつ）', 'belt': 'ベルト', 'lever': 'レバー＋1発ずつ',
              'single': '1発ずつ'}
MODE_NAME = {'auto': 'フルオート', 'burst': 'バースト', 'single': '単発'}

# ---- 銃72丁 ----
# (アイテムID, 名前, 種類, パックのモデル, 射撃モード, ダメージ, レート, マガジン, 装填方式, 登場年, 黒色火薬か, 個別の値)
# 個別の値: 前の16丁の反動・精度など（'rv','rh','hip','ads'）、'reload' = 装填秒、'tint' など
G = [
    # ピストル
    ('gun_p16', 'P16', 'pistol', 'gun_pistol_glock_17', 'single', 25, 400, 17, 'mag', 1982, False, {'rv': 1.2, 'rh': 15, 'hip': 54, 'ads': 49, 'reload': 1.5}),
    ('gun_m1911a3', 'M1911A3', 'pistol', 'gun_pistol_m1911a1', 'single', 33, 327, 7, 'mag', 1924, False, {'rv': 1.67, 'rh': 12, 'hip': 54, 'ads': 54, 'reload': 1.9}),
    ('gun_desert_eagle', 'Desert Eagle .50 AE', 'pistol', 'gun_pistol_desert_eagle_50', 'single', 50, 300, 7, 'mag', 1983, False, {'reload': 2.0}),
    ('gun_five_seven', 'FN Five-seveN', 'pistol', 'gun_pistol_fn_fiveseven', 'single', 22, 450, 20, 'mag', 1998, False, {}),
    ('gun_m92fs', 'Beretta 92FS', 'pistol', 'gun_pistol_beretta_m92fs', 'single', 25, 400, 15, 'mag', 1985, False, {}),
    ('gun_p226', 'SIG Sauer P226', 'pistol', 'gun_pistol_sig_p226', 'single', 25, 400, 15, 'mag', 1984, False, {}),
    ('gun_usp45', 'H&K USP .45 Tactical', 'pistol', 'gun_pistol_hk_usp_tactical', 'single', 33, 350, 12, 'mag', 1993, False, {}),
    ('gun_luger_p08', 'Luger P08', 'pistol', 'gun_hist_luger_p08', 'single', 25, 400, 8, 'mag', 1908, False, {}),
    ('gun_mauser_c96', 'Mauser C96', 'pistol', 'gun_hist_mauser_c96', 'single', 24, 400, 10, 'clip', 1896, False, {'reload': 2.2}),
    ('gun_nambu14', '南部十四年式', 'pistol', 'gun_hist_nambu_type14', 'single', 20, 400, 8, 'mag', 1925, False, {}),
    ('gun_volcanic', 'Volcanic pistol', 'pistol', 'gun_west_volcanic_pistol', 'single', 20, 90, 10, 'lever', 1855, True, {}),
    # リボルバー
    ('gun_mr44', 'MR-44', 'revolver', 'gun_rev_sw_model29_44', 'single', 66, 163, 6, 'cylinder', 1955, False, {'rv': 6, 'rh': 12, 'hip': 54, 'ads': 24}),
    ('gun_python', 'Colt Python .357', 'revolver', 'gun_rev_colt_python_357', 'single', 50, 200, 6, 'cylinder', 1955, False, {}),
    ('gun_mr73', 'Manurhin MR73', 'revolver', 'gun_rev_manurhin_mr73', 'single', 50, 200, 6, 'cylinder', 1973, False, {}),
    ('gun_sw500', 'S&W Model 500', 'revolver', 'gun_rev_sw_model500', 'single', 100, 120, 5, 'cylinder', 2003, False, {}),
    ('gun_colt_walker', 'Colt Walker 1847', 'revolver', 'gun_west_colt_walker_1847', 'single', 60, 100, 6, 'gate', 1847, True, {}),
    ('gun_remington_1858', 'Remington 1858', 'revolver', 'gun_west_remington_1858', 'single', 50, 120, 6, 'gate', 1858, True, {}),
    ('gun_buntline', 'Colt Buntline Special', 'revolver', 'gun_west_buntline_special', 'single', 45, 120, 6, 'gate', 1876, True, {}),
    # マシンピストル
    ('gun_glock18c', 'Glock 18C', 'mp', 'gun_mp_glock_18c', 'auto', 25, 1200, 33, 'mag', 1996, False, {}),
    ('gun_micro_uzi', 'Micro Uzi', 'mp', 'gun_mp_micro_uzi', 'auto', 25, 1250, 32, 'mag', 1986, False, {}),
    ('gun_skorpion', 'Skorpion vz.61', 'mp', 'gun_mp_skorpion_vz61', 'auto', 20, 850, 20, 'mag', 1961, False, {}),
    # SMG
    ('gun_mp5a3', 'H&K MP5A3', 'smg', 'gun_smg_hk_mp5a3', 'auto', 26, 800, 30, 'mag', 1966, False, {}),
    ('gun_mp7a1', 'H&K MP7A1', 'smg', 'gun_smg_hk_mp7a1', 'auto', 22, 950, 40, 'mag', 2001, False, {}),
    ('gun_p90', 'FN P90', 'smg', 'gun_bullpup_fn_p90', 'auto', 22, 900, 50, 'mag', 1990, False, {}),
    ('gun_uzi', 'Uzi', 'smg', 'gun_smg_imi_uzi', 'auto', 25, 600, 32, 'mag', 1954, False, {}),
    ('gun_vector', 'KRISS Vector', 'smg', 'gun_smg_kriss_vector', 'auto', 28, 1200, 33, 'mag', 2009, False, {}),
    ('gun_mp46', 'MP-46', 'smg', 'gun_smg_sig_mpx', 'auto', 26, 830, 30, 'mag', 2013, False, {'rv': 0.6, 'rh': 31.7, 'hip': 47, 'ads': 30, 'reload': 1.5}),
    ('gun_evo3', 'CZ Scorpion EVO 3', 'smg', 'gun_smg_cz_scorpion_evo3', 'auto', 25, 1150, 30, 'mag', 2009, False, {}),
    ('gun_ppsh41', 'PPSh-41', 'smg', 'gun_ww2_ppsh41', 'auto', 22, 900, 71, 'mag', 1941, False, {}),
    ('gun_mp40', 'MP40', 'smg', 'gun_ww2_mp40', 'auto', 25, 550, 32, 'mag', 1940, False, {}),
    ('gun_thompson', 'Thompson M1928', 'smg', 'gun_ww2_thompson_m1928', 'auto', 28, 700, 50, 'mag', 1928, False, {}),
    # カービン
    ('gun_m4a1', 'M4A1 SOPMOD', 'carbine', 'gun_rifle_m4a1_sopmod', 'auto', 25, 900, 30, 'mag', 1994, False, {}),
    ('gun_m1_carbine', 'M1 Carbine', 'carbine', 'gun_ww2_m1_carbine', 'single', 28, 350, 15, 'mag', 1942, False, {}),
    # アサルトライフル（旧DMRの Mk 14 EBR・VSS もここ）
    ('gun_ak6d', 'Ak 6D', 'ar', 'gun_rifle_ak47_akm', 'auto', 35, 600, 30, 'mag_ak', 1959, False, {'rv': 0.85, 'rh': 20, 'hip': 40, 'ads': 25, 'reload': 2.3}),
    ('gun_ak214', 'AK-214', 'ar', 'gun_rifle_ak74m', 'auto', 20, 650, 30, 'mag_ak', 1991, False, {'rv': 0.51, 'rh': 7.4, 'hip': 47, 'ads': 88}),
    ('gun_m38', 'M38', 'ar', 'gun_rifle_hk416d', 'auto', 26, 830, 30, 'mag', 2005, False, {'rv': 0.79, 'rh': 41.4, 'hip': 40, 'ads': 20}),
    ('gun_scar_l', 'FN SCAR-L', 'ar', 'gun_rifle_scar_l_mk16', 'auto', 24, 625, 30, 'mag', 2009, False, {}),
    ('gun_sg550', 'SIG SG 550', 'ar', 'gun_rifle_sig_sg550', 'auto', 24, 700, 30, 'mag_ak', 1990, False, {}),
    ('gun_mk22', 'Mk 14 EBR', 'ar', 'gun_dmr_mk14_ebr', 'single', 41, 257, 20, 'mag_ak', 2004, False, {'rv': 1.75, 'rh': 8, 'hip': 34, 'ads': 65, 'reload': 2.6}),
    ('gun_vss', 'VSS Vintorez', 'ar', 'gun_dmr_vss_vintorez', 'auto', 30, 700, 20, 'mag_ak', 1987, False, {'quiet': True}),
    # ブルパップ
    ('gun_famas', 'FAMAS F1', 'bullpup', 'gun_bullpup_famas_f1', 'auto', 24, 1000, 25, 'mag', 1978, False, {}),
    ('gun_aug', 'Steyr AUG A3', 'bullpup', 'gun_bullpup_steyr_aug', 'auto', 24, 680, 30, 'mag', 1977, False, {}),
    ('gun_tavor', 'Tavor X95', 'bullpup', 'gun_bullpup_iwi_tavor_x95', 'auto', 24, 900, 30, 'mag', 2009, False, {}),
    ('gun_qbz95', 'QBZ-95', 'bullpup', 'gun_bullpup_qbz95', 'auto', 24, 650, 30, 'mag_ak', 1995, False, {}),
    ('gun_l85a2', 'SA80 L85A2', 'bullpup', 'gun_bullpup_sa80_l85a2', 'auto', 24, 610, 30, 'mag', 1985, False, {}),
    # 重AR
    ('gun_scr17', 'SCR-17', 'heavy_ar', 'gun_dmr_scar_h_mk17', 'single', 35, 720, 20, 'mag', 2009, False, {'rv': 1.16, 'rh': 40.8, 'hip': 40, 'ads': 17, 'reload': 2.5}),
    ('gun_fal', 'FN FAL', 'heavy_ar', 'gun_dmr_fn_fal', 'auto', 35, 650, 20, 'mag', 1953, False, {}),
    ('gun_g3a3', 'H&K G3A3', 'heavy_ar', 'gun_dmr_hk_g3a3', 'auto', 35, 600, 20, 'mag', 1959, False, {}),
    # スナイパー（旧DMRの SVD-T・M1 Garand もここ）
    ('gun_svdt', 'SVD-T', 'sniper', 'gun_dmr_dragunov_svd', 'single', 41, 300, 10, 'mag_ak', 1963, False, {'rv': 1.57, 'rh': 10, 'hip': 34, 'ads': 55, 'reload': 2.6}),
    ('gun_m1_garand', 'M1 Garand', 'sniper', 'gun_ww2_m1_garand', 'single', 40, 300, 8, 'clip', 1936, False, {'ads': 70, 'reload': 2.4}),
    ('gun_rsr1', 'RSR-1', 'sniper', 'gun_sniper_ai_awm', 'single', 100, 38, 5, 'bolt_mag', 1996, False, {'rv': 1.8, 'rh': 12, 'hip': 29, 'ads': 100, 'reload': 3.0}),
    ('gun_m82a1', 'Barrett M82A1', 'sniper', 'gun_sniper_barrett_m82a1', 'single', 150, 120, 10, 'mag', 1989, False, {'rv': 2.6, 'hip': 25, 'reload': 3.2}),
    ('gun_sv96', 'SV-96', 'sniper', 'gun_sniper_remington_m24', 'single', 100, 38, 5, 'bolt_mag', 1988, False, {'rv': 1.25, 'rh': 10, 'hip': 34, 'ads': 100, 'reload': 3.0}),
    ('gun_m2018', 'M2018 ESR', 'sniper', 'gun_sniper_remington_msr', 'single', 100, 43, 5, 'bolt_mag', 2009, False, {'rv': 1.5, 'rh': 10, 'hip': 34, 'ads': 100, 'reload': 3.0}),
    # ボルトアクション
    ('gun_kar98k', 'Kar98k', 'bolt', 'gun_ww2_kar98k', 'single', 95, 35, 5, 'clip', 1935, False, {}),
    ('gun_mosin', 'Mosin-Nagant（スコープ）', 'bolt', 'gun_ww2_mosin_nagant_pu', 'single', 95, 32, 5, 'clip', 1930, False, {}),
    ('gun_arisaka99', '九九式小銃', 'bolt', 'gun_ww2_arisaka_type99', 'single', 90, 35, 5, 'clip', 1939, False, {}),
    # ショットガン
    ('gun_m37a1', 'M37A1', 'shotgun', 'gun_sg_mossberg_590a1', 'single', 134, 94, 8, 'tube_pump', 1987, False, {'rv': 3.61, 'rh': 12, 'hip': 40, 'ads': 10}),
    ('gun_m1018', 'M1018', 'shotgun', 'gun_sg_benelli_m4', 'single', 115, 200, 7, 'tube_semi', 1998, False, {'rv': 2.41, 'rh': 15, 'hip': 40, 'ads': 10}),
    ('gun_spas12', 'SPAS-12', 'shotgun', 'gun_sg_franchi_spas12', 'single', 115, 180, 8, 'tube_semi', 1979, False, {}),
    ('gun_saiga12k', 'Saiga-12K', 'shotgun', 'gun_sg_saiga_12k', 'single', 115, 200, 8, 'mag_ak', 1997, False, {'reload': 2.4}),
    ('gun_aa12', 'AA-12', 'shotgun', 'gun_sg_aa12_auto', 'auto', 100, 300, 20, 'mag', 1972, False, {'reload': 2.6}),
    ('gun_ss12', 'SS-12', 'shotgun', 'gun_sg_coach_sawed_off', 'single', 89, 150, 2, 'break', 1900, False, {'rv': 2.71, 'rh': 15, 'hip': 40, 'ads': 6, 'reload': 2.2}),
    # LMG
    ('gun_m249', 'M249 SAW', 'lmg', 'gun_lmg_m249_saw', 'auto', 22, 800, 100, 'belt', 1984, False, {}),
    ('gun_m60e4', 'M60E4', 'lmg', 'gun_lmg_m60e4', 'auto', 35, 550, 100, 'belt', 1994, False, {}),
    ('gun_mg42', 'MG 42', 'lmg', 'gun_lmg_mg42', 'auto', 30, 1200, 50, 'belt', 1942, False, {}),
    ('gun_pkm', 'PKM', 'lmg', 'gun_lmg_pkm', 'auto', 35, 650, 100, 'belt', 1969, False, {}),
    ('gun_rpk74', 'RPK-74', 'lmg', 'gun_lmg_rpk74_drum', 'auto', 20, 600, 45, 'mag_ak', 1974, False, {}),
    # レバーアクション・単発ライフル（黒色火薬）
    ('gun_henry_1860', 'Henry 1860', 'lever', 'gun_west_henry_1860', 'single', 35, 120, 15, 'lever', 1860, True, {}),
    ('gun_spencer_1860', 'Spencer 1860', 'lever', 'gun_west_spencer_1860', 'single', 45, 90, 7, 'lever', 1860, True, {}),
    ('gun_winchester_1873', 'Winchester 1873', 'lever', 'gun_west_winchester_1873', 'single', 40, 130, 15, 'lever', 1873, True, {}),
    ('gun_sharps_1874', 'Sharps 1874', 'rifle', 'gun_west_sharps_1874', 'single', 100, 15, 1, 'single', 1874, True, {}),
]

# 装填の秒数（仮値）。1発ずつの方式は [開ける, 1発, 閉じる]
RELOAD = {'mag': 2.0, 'mag_ak': 2.2, 'bolt_mag': 3.0, 'clip': 2.6, 'break': 2.2, 'belt': 4.5}
PER_ROUND = {'tube_pump': (0.3, 0.5, 0.45), 'tube_semi': (0.3, 0.45, 0.4), 'cylinder': (0.6, 0.4, 0.35),
             'gate': (0.4, 0.55, 0.3), 'lever': (0.3, 0.45, 0.35), 'single': (0.4, 0.9, 0.4)}
HANDGUN_RELOAD = 1.6

# ---- 銃の部品（仕様 #25「部品の形」とアイテムツリーの「中間素材決定」） ----
# 決まっているもの: 鋼管→鋼バレル、鋼鉄のロッド→鋼ボルト、鉄管→鉄バレル、鉄のロッド→鉄ボルト（どれも1個から1個）、フレームは素材別の5種。
# 仮値: 鉄管・鋼鉄のロッドの作り方、フレームの個数、秒数。素材は #25 の「ポリマー→プラスチック、アルミ→アルミ板、鋼→鋼板」だが、
# アルミ板と鋼板というアイテムはまだ無いので、前と同じくアルミケースと鋼梁で代える。
# (id, 名前, 色, 秒, 材料, 材料の数, できる数, 手作りの工程数。None = 設備だけ。鋼管・プラスチックなどと同じ)
PARTS = [
    ('iron_pipe', '鉄管', '#8f979f', 6, 'iron_ingot', 3, 2, 2),
    ('steel_rod', '鋼鉄のロッド', '#737d88', 4, 'steel_ingot', 1, 1, None),
    ('iron_barrel', '鉄バレル', '#7d858d', 4, 'iron_pipe', 1, 1, 2),
    ('steel_barrel', '鋼バレル', '#4c545d', 4, 'steel_pipe', 1, 1, None),
    ('iron_bolt', '鉄ボルト', '#a0a8b0', 4, 'iron_rod', 1, 1, 2),
    ('steel_bolt', '鋼ボルト', '#66707b', 4, 'steel_rod', 1, 1, None),
    ('wood_frame', '木材フレーム', '#8b6a3e', 4, 'wood', 1, 1, 2),
    ('iron_frame', '鉄フレーム', '#8d959d', 4, 'iron_plate', 1, 1, 2),
    ('steel_frame', '鋼鉄フレーム', '#565e68', 4, 'steel_beam', 1, 2, None),
    ('aluminum_frame', 'アルミフレーム', '#aab6bf', 4, 'aluminum_casing', 1, 1, None),
    ('polymer_frame', 'ポリマーフレーム', '#3a3f45', 4, 'plastic', 1, 1, None),
    # 弾の部品（2026-12-24 ユーザー決定: 弾頭は鉛、薬莢は真鍮。1個から10個、4秒）
    ('bullet_tip', '弾頭', '#6f7480', 4, 'lead_ingot', 1, 10, 2),
    ('cartridge_case', '薬莢', '#cfa349', 4, 'brass_ingot', 1, 10, 2),
]
PART_NOTES = {
    'bullet_tip': '鉛インゴットから作る、弾の先の部分。薬莢・無煙火薬と合わせて弾にする',
    'cartridge_case': '真鍮インゴットから作る、火薬を入れる筒。弾頭・無煙火薬と合わせて弾にする',
}
PART_IDS = {p[0] for p in PARTS}

# 1つのレシピで直接使う素材の種類の上限（仕様 #668）
MAX_INPUTS = 4

# ---- 銃の材料（アイテムツリー item-tree/gunpowder-guns の「レシピ材料」どおり。違うのは KRISS Vector だけ。72丁とも「製品決定」） ----
# フレームは素材だけ書く（iron = iron_frame）。右の名前はツリーでの名前（ゲームの名前と違う銃だけ）
GUN_PARTS = {
    'gun_p16': 'polymer:5 iron:2 steel_bolt:1 steel_barrel:1',  # Glock 17
    'gun_m1911a3': 'steel:4 steel_bolt:1 wood:1 steel_barrel:1',  # Colt M1911A1
    'gun_desert_eagle': 'steel:6 steel_bolt:2 steel_barrel:1',
    'gun_five_seven': 'polymer:5 iron:2 steel_bolt:1 steel_barrel:1',
    'gun_m92fs': 'aluminum:4 steel:3 steel_bolt:1 steel_barrel:1',
    'gun_p226': 'aluminum:4 steel:3 steel_bolt:1 steel_barrel:1',
    'gun_usp45': 'polymer:5 iron:2 steel_bolt:1 steel_barrel:1',
    'gun_luger_p08': 'steel:5 steel_bolt:1 steel_barrel:1',
    'gun_mauser_c96': 'steel:4 steel_bolt:1 wood:1 steel_barrel:1',
    'gun_nambu14': 'steel:4 steel_bolt:1 wood:1 steel_barrel:1',  # Nambu Type 14
    'gun_volcanic': 'iron:3 iron_bolt:1 wood:1 iron_barrel:1',
    'gun_mr44': 'steel:6 steel_bolt:1 wood:1 steel_barrel:1',  # S&W Model 29 .44
    'gun_python': 'steel:6 steel_bolt:1 wood:1 steel_barrel:1',
    'gun_mr73': 'steel:6 steel_bolt:1 wood:1 steel_barrel:1',
    'gun_sw500': 'steel:7 steel_bolt:1 steel_barrel:1',
    'gun_colt_walker': 'iron:3 wood:1 iron_bolt:1 iron_barrel:1',
    'gun_remington_1858': 'iron:3 wood:1 iron_bolt:1 iron_barrel:1',
    'gun_buntline': 'iron:3 wood:1 iron_bolt:1 iron_barrel:1',
    'gun_glock18c': 'polymer:6 iron:3 steel_bolt:1 steel_barrel:1',
    'gun_micro_uzi': 'steel:7 iron:2 steel_bolt:1 steel_barrel:1',
    'gun_skorpion': 'steel:6 steel_bolt:2 wood:2 steel_barrel:1',
    'gun_mp5a3': 'steel:7 polymer:4 steel_bolt:2 steel_barrel:2',
    'gun_mp7a1': 'polymer:8 iron:3 steel_bolt:2 steel_barrel:2',
    'gun_p90': 'polymer:9 iron:2 steel_bolt:2 steel_barrel:2',
    'gun_uzi': 'steel:9 steel_bolt:2 wood:2 steel_barrel:2',
    # ツリーは鉄フレーム2も入れて5種類。素材は4つまで（仕様 #668）なので、鉄フレームの分をアルミフレームへ寄せた（仮）
    'gun_vector': 'polymer:8 aluminum:4 steel_bolt:1 steel_barrel:2',
    'gun_mp46': 'aluminum:7 iron:4 steel_bolt:2 steel_barrel:2',  # SIG MPX
    'gun_evo3': 'polymer:8 iron:3 steel_bolt:2 steel_barrel:2',
    'gun_ppsh41': 'steel:5 steel_bolt:2 wood:3 steel_barrel:2',
    'gun_mp40': 'steel:7 steel_bolt:2 polymer:1 steel_barrel:2',
    'gun_thompson': 'steel:6 steel_bolt:1 wood:3 steel_barrel:2',
    'gun_m4a1': 'aluminum:7 polymer:5 steel_bolt:4 steel_barrel:2',
    'gun_m1_carbine': 'wood:4 steel:6 steel_bolt:2 steel_barrel:2',
    'gun_ak6d': 'iron:10 wood:4 steel_bolt:4 steel_barrel:2',  # AKM
    'gun_ak214': 'iron:9 polymer:5 steel_bolt:4 steel_barrel:2',  # AK-74M
    'gun_m38': 'aluminum:9 iron:5 steel_bolt:4 steel_barrel:2',  # HK416D
    'gun_scar_l': 'polymer:9 aluminum:5 steel_bolt:4 steel_barrel:2',
    'gun_sg550': 'iron:8 polymer:6 steel_bolt:4 steel_barrel:2',
    'gun_mk22': 'aluminum:10 polymer:6 steel_bolt:5 steel_barrel:3',  # Mk14 EBR
    'gun_vss': 'iron:13 wood:4 steel_bolt:4 steel_barrel:3',
    'gun_famas': 'polymer:10 iron:5 steel_bolt:3 steel_barrel:2',
    'gun_aug': 'polymer:10 aluminum:4 steel_bolt:4 steel_barrel:2',
    'gun_tavor': 'polymer:11 iron:4 steel_bolt:3 steel_barrel:2',
    'gun_qbz95': 'polymer:10 iron:5 steel_bolt:3 steel_barrel:2',
    'gun_l85a2': 'iron:9 polymer:6 steel_bolt:3 steel_barrel:2',
    'gun_scr17': 'polymer:11 aluminum:6 steel_bolt:4 steel_barrel:3',  # FN SCAR-H
    'gun_fal': 'iron:11 wood:5 steel_bolt:5 steel_barrel:3',
    'gun_g3a3': 'iron:13 polymer:4 steel_bolt:4 steel_barrel:3',
    'gun_svdt': 'iron:12 wood:5 steel_bolt:4 steel_barrel:3',  # Dragunov SVD
    'gun_m1_garand': 'wood:5 steel:8 steel_bolt:3 steel_barrel:2',
    'gun_rsr1': 'aluminum:9 polymer:8 steel_bolt:6 steel_barrel:3',  # AI AWM
    'gun_m82a1': 'iron:12 aluminum:6 steel_bolt:5 steel_barrel:3',
    'gun_sv96': 'steel:12 polymer:6 steel_bolt:5 steel_barrel:3',  # Remington M24
    'gun_m2018': 'aluminum:11 polymer:6 steel_bolt:6 steel_barrel:3',  # Remington MSR
    'gun_kar98k': 'wood:5 steel:8 steel_bolt:3 steel_barrel:3',
    'gun_mosin': 'wood:5 steel:8 steel_bolt:3 steel_barrel:3',
    'gun_arisaka99': 'wood:5 steel:8 steel_bolt:3 steel_barrel:3',  # Arisaka Type 99
    'gun_m37a1': 'iron:10 polymer:5 steel_bolt:3 steel_barrel:2',  # Mossberg 590A1
    'gun_m1018': 'aluminum:8 polymer:6 steel_bolt:4 steel_barrel:2',  # Benelli M4
    'gun_spas12': 'iron:11 polymer:4 steel_bolt:3 steel_barrel:2',
    'gun_saiga12k': 'iron:12 polymer:3 steel_bolt:3 steel_barrel:2',
    'gun_aa12': 'iron:12 polymer:3 steel_bolt:3 steel_barrel:2',
    'gun_ss12': 'wood:4 iron:7 steel_bolt:3 steel_barrel:2',  # sawed-off double barrel
    'gun_m249': 'iron:14 aluminum:7 steel_bolt:5 steel_barrel:3',
    'gun_m60e4': 'iron:16 polymer:5 steel_bolt:5 steel_barrel:3',
    'gun_mg42': 'iron:15 steel_bolt:5 steel_barrel:3',
    'gun_pkm': 'iron:17 wood:4 steel_bolt:5 steel_barrel:3',
    'gun_rpk74': 'iron:17 polymer:4 steel_bolt:5 steel_barrel:3',
    'gun_henry_1860': 'wood:4 iron:5 iron_bolt:2 iron_barrel:2',
    'gun_spencer_1860': 'wood:4 iron:5 iron_bolt:2 iron_barrel:2',
    'gun_winchester_1873': 'wood:4 iron:5 iron_bolt:2 iron_barrel:2',
    'gun_sharps_1874': 'wood:4 iron:6 iron_bolt:2 iron_barrel:2',
}

# ---- 台のタブと小分け（アイテムツリーの「枠 › 製造国」そのまま。2026-12-23 ガンスミス台の作り直し） ----
GUN_TREE = {
    ('pistol', 'アメリカ'): 'gun_volcanic gun_m1911a3 gun_desert_eagle gun_colt_walker gun_remington_1858 gun_buntline gun_mr44 gun_python gun_sw500',
    ('pistol', 'ドイツ'): 'gun_mauser_c96 gun_luger_p08 gun_usp45',
    ('pistol', '日本'): 'gun_nambu14',
    ('pistol', 'その他'): 'gun_p16 gun_p226 gun_m92fs gun_five_seven gun_mr73 gun_skorpion gun_micro_uzi gun_glock18c',
    ('smg', 'アメリカ'): 'gun_thompson gun_vector gun_mp46',
    ('smg', 'ドイツ'): 'gun_mp40 gun_mp5a3 gun_mp7a1',
    ('smg', 'ソ連・ロシア'): 'gun_ppsh41',
    ('smg', 'その他'): 'gun_uzi gun_p90 gun_evo3',
    ('rifle', 'アメリカ'): 'gun_m1_carbine gun_m4a1 gun_m1_garand gun_henry_1860 gun_spencer_1860 gun_winchester_1873 gun_sharps_1874',
    ('rifle', 'ドイツ'): 'gun_m38 gun_g3a3',
    ('rifle', 'ソ連・ロシア'): 'gun_ak6d gun_ak214',
    ('rifle', 'その他'): 'gun_sg550 gun_scar_l gun_aug gun_famas gun_l85a2 gun_qbz95 gun_tavor gun_fal gun_scr17',
    ('sniper', 'アメリカ'): 'gun_mk22 gun_sv96 gun_m82a1 gun_m2018',
    ('sniper', 'ドイツ'): 'gun_kar98k',
    ('sniper', 'ソ連・ロシア'): 'gun_vss gun_svdt gun_mosin',
    ('sniper', '日本'): 'gun_arisaka99',
    ('sniper', 'その他'): 'gun_rsr1',
    ('shotgun', 'アメリカ'): 'gun_aa12 gun_m37a1',
    ('shotgun', 'ソ連・ロシア'): 'gun_saiga12k',
    ('shotgun', 'その他'): 'gun_ss12 gun_spas12 gun_m1018',
    ('lmg', 'アメリカ'): 'gun_m60e4',
    ('lmg', 'ドイツ'): 'gun_mg42',
    ('lmg', 'ソ連・ロシア'): 'gun_pkm gun_rpk74',
    ('lmg', 'その他'): 'gun_m249',
}
GUN_FAMILY = {gid: key for key, ids in GUN_TREE.items() for gid in ids.split()}

# 種類ごとの重さ（作る秒数と工程数の倍率）: 拳銃が一番軽い
WEIGHT = {'pistol': 1, 'revolver': 1, 'mp': 1.3, 'smg': 1.6, 'carbine': 1.7, 'ar': 2, 'bullpup': 2, 'heavy_ar': 2.3,
          'sniper': 2.6, 'bolt': 2.2, 'shotgun': 2, 'lmg': 3, 'lever': 1.8, 'rifle': 2}


# 元からスコープが載っている銃（パックの Glass 部品。src/render/gunGlb.js の BUILT_IN_SCOPE と同じ）
BUILT_IN_SCOPE = {
    'gun_sniper_remington_m24': 6, 'gun_sniper_ai_awm': 8, 'gun_sniper_remington_msr': 8, 'gun_sniper_barrett_m82a1': 6,
    'gun_dmr_dragunov_svd': 4, 'gun_dmr_mk14_ebr': 4, 'gun_bullpup_sa80_l85a2': 4, 'gun_ww2_mosin_nagant_pu': 3,
}


# ---- 銃ごとの枠（2026-12-25。実物に付けられるかを調べ、銃のモデルのレールも見て決めた） ----
# マズル・バレル・エルゴノミクスはどの銃にもある（付く物は fits で絞る）
# 照準器を載せられる銃（レール・専用の台座がある）。ほかはアイアンサイトだけ。元からスコープの載った銃も付け替えられない
OPTIC_GUNS = set('''desert_eagle mp5a3 p90 mp7a1 vector evo3 mp46 m4a1 vss sg550 ak214 m38 scar_l aug qbz95 tavor
    g3a3 scr17 saiga12k aa12 m1018 m249 m60e4'''.split())
# 専用の台座の銃: 決まった1つを付けるか外すかだけ（レールが無いので、ほかのサイトは選べない）
FIXED_SIGHT = {
    **{gid: 'scope_4x_cross' for gid in 'vss g3a3 sg550 ak214'.split()},
    'qbz95': 'scope_3x_cross',
    **{gid: 'sight_reddot_circle' for gid in 'mp5a3 saiga12k'.split()},
}
# 下にグリップを付けられる銃（前の持ち手が元から付いている銃は入れない）
GRIP_GUNS = set('vector evo3 mp46 m4a1 mk22 m38 scar_l l85a2 tavor scr17 m2018 m249'.split())
# 横（拳銃はフレームの下のレール）にレーザー・ライトを付けられる銃
SIDE_GUNS = GRIP_GUNS | set('p16 desert_eagle p226 usp45 five_seven glock18c p90 mp7a1 aug m60e4'.split())
# 射撃モードを切り替えられる銃（先頭から順に切り替わる。最初に選ばれているのは G の射撃モード）。ほかは1つだけ
FIRE_MODES = {gid: ['single', 'auto'] for gid in '''skorpion micro_uzi glock18c thompson ppsh41 uzi mp5a3 p90 mp7a1 mp46 m4a1 ak6d
    vss ak214 mk22 m38 scar_l aug l85a2 qbz95 tavor fal g3a3 scr17 rpk74'''.split()}
FIRE_MODES.update({gid: ['single', 'burst', 'auto'] for gid in 'vector evo3 sg550 famas'.split()})
BURST = {'vector': 2}  # バーストの発数（書いていない銃は3発）


def gun_slots(gid, model):
    key = gid[4:]
    return {'sight': int(key in OPTIC_GUNS and model not in BUILT_IN_SCOPE), 'muzzle': 1, 'barrel': 1,
            'underbarrel': int(key in GRIP_GUNS), 'side': int(key in SIDE_GUNS), 'mod': 1}


def gun_recipe_inputs(gid):
    out = []
    for entry in GUN_PARTS[gid].split():
        part, amount = entry.split(':')
        out.append((part if part in PART_IDS else f'{part}_frame', int(amount)))
    return out


def scaled_base(cls, dmg, extra):
    rv, rh, hip, ads = CLASSES[cls][3]
    if 'rv' not in extra:
        # ダメージが基準より大きい銃は反動も大きく（0.75〜1.6倍）
        rv = round(rv * max(0.75, min(1.6, (dmg / CLASSES[cls][4]) ** 0.6)), 2)
    return (extra.get('rv', rv), extra.get('rh', rh), extra.get('hip', hip), extra.get('ads', ads))


def spread_hip(hip):
    """腰撃ちの点数（0〜100、高いほど正確）→ ばらつき（度）"""
    return round((100 - hip) / 100 * 12, 2)


def spread_ads(ads):
    """精度の点数（0〜100）→ 構えたときのばらつき（度）"""
    return round((100 - ads) / 100 * 4, 2)


def gun_item(row):
    gid, name, cls, model, mode, dmg, rpm, mag, style, year, black, extra = row
    cname, ammo, rng, _base, _dmg, limit, color = CLASSES[cls]
    if black:
        ammo = BLACKPOWDER
    rv, rh, hip, ads = scaled_base(cls, dmg, extra)
    handgun = cls in ('pistol', 'revolver', 'mp')
    shotgun = cls == 'shotgun'
    equip = {
        'type': 'shotgun' if shotgun else ('auto' if mode == 'auto' else 'single'),
        'gunClass': cls,
        'classLabel': CLASSES[cls][0],
        'model': model,
        'fireMode': mode,
        'damage': dmg,
        'rpm': rpm,
        'cooldownSeconds': round(60 / rpm, 4),
        'range': rng,
        'recoil': {'vertical': rv, 'horizontal': rh},
        'spreadHip': spread_hip(hip),
        'spreadAds': spread_ads(ads),
        'spreadDegrees': spread_hip(hip),
        'ammo': ammo,
        'magazine': mag,
        'reloadStyle': style,
        'year': year,
        'slots': gun_slots(gid, model),
        'attachmentLimit': limit,
    }
    equip['family'], equip['country'] = GUN_FAMILY[gid]
    if black:
        equip['blackPowder'] = True
    if gid[4:] in FIXED_SIGHT:
        equip['fixedSight'] = FIXED_SIGHT[gid[4:]]
    modes = FIRE_MODES.get(gid[4:], [mode])
    assert mode in modes, gid
    if len(modes) > 1:
        equip['fireModes'] = modes
    if 'burst' in modes:
        equip['burst'] = BURST.get(gid[4:], 3)
        equip['burstGapSeconds'] = 0.35
    if shotgun:
        equip['pellets'] = 8
        equip['pelletSpread'] = 8 if style == 'break' else 10
        equip['falloffRange'] = 7
    if style == 'bolt_mag' or (style == 'clip' and cls == 'bolt'):
        equip['boltAction'] = True
    if style == 'tube_pump':
        equip['pumpAction'] = True
    if style == 'lever':
        equip['leverAction'] = True
    if cls in ('pistol', 'revolver', 'mp'):
        equip['handgun'] = True
    if extra.get('quiet'):
        equip['quiet'] = True  # 消音器が一体の銃（VSS）
        equip['noticeRange'] = 25
    if model in BUILT_IN_SCOPE:
        equip['builtInScope'] = BUILT_IN_SCOPE[model]  # 元から載っているスコープの倍率（サイトは付けられない）
    if style in PER_ROUND:
        o, r, c = PER_ROUND[style]
        if handgun and style == 'cylinder':
            o, r, c = 0.6, 0.4, 0.35
        equip['openSeconds'], equip['perRoundSeconds'], equip['closeSeconds'] = o, r, c
    else:
        equip['reloadSeconds'] = extra.get('reload', HANDGUN_RELOAD if handgun else RELOAD[style])
    note = f"{cname}（{year}年）。{'・'.join(MODE_NAME[m] for m in modes)}{'切り替え' if len(modes) > 1 else ''}・{STYLE_NAME[style]}。ダメージ{dmg}・レート{rpm}・マガジン{mag}"
    return {'id': gid, 'name': name, 'category': 'equipment', 'color': color, 'stackSize': 1, 'equip': equip, 'note': note}


def recipe(rid, name, building, seconds, inputs, outputs, hammers=None, phase=None):
    out = {'id': rid, 'name': name, 'building': building, 'seconds': seconds,
           'inputs': [{'item': i, 'amount': a} for i, a in inputs],
           'outputs': [{'item': i, 'amount': a} for i, a in outputs]}
    if hammers is not None:
        out['handcraftHammers'] = hammers
    if phase is not None:
        out['phase'] = phase
    return out


# ---- アタッチメント ----
# 見た目はパックの28種のうち26種（バイポッドとハンドストップは仕様で無し）。'model' がパックのアタッチメントのID。
# アイアンサイトは部品にしない（サイト枠が空のとき、銃の照門・照星で狙う。2026-12-25）。
# サイト（35種。レティクルは sights/*.svg）: 倍率ごとにパックの光学サイトの見た目を割り当てる
SIGHTS = []
for key, label, n, model in (('dot', '点', 1, 'opt_reflex_open_rds'), ('circle', '点＋円', 2, 'opt_tube_red_dot'), ('cross', '十字', 3, 'opt_pistol_micro_rds')):
    SIGHTS.append((f'sight_reddot_{key}', f'レッドドット（{label}）', 1, 'window', f'sights/reddot-{n}-{key}.svg', model,
                   [('iron_plate', 2), ('wire', 4), ('quartz', 2)]))
for key, label, n in (('ring', '円', 1), ('twodot', '2点', 2)):
    SIGHTS.append((f'sight_holo_{key}', f'ホロサイト（{label}）', 1, 'window', f'sights/holo-{n}-{key}.svg', 'opt_holo_tactical', [('iron_plate', 3), ('wire', 6), ('quartz', 4)]))
LOW = (('cross', '十字'), ('chevron', 'シェブロン'), ('german', 'ドイツ式'))
for zoom, tag in ((1.5, '1.5x'), (2, '2x'), (2.5, '2.5x'), (3, '3x')):
    quartz = {1.5: 4, 2: 5, 2.5: 6, 3: 7}[zoom]
    model = 'opt_lpvo_1_6x' if zoom <= 2 else 'opt_vintage_25x'
    for key, label in LOW:
        mats = [('steel_pipe', 1), ('quartz', quartz), ('wire', 4)] + ([('circuit_board', 1)] if zoom > 2 else [])
        SIGHTS.append((f'scope_{tag.replace(".", "_")}_{key}', f'{zoom:g}倍スコープ（{label}）', zoom, 'scope', f'sights/zoom-{tag}-{key}.svg', model, mats))
for key, label, n, file_key in (('chevron', 'シェブロン', 1, 'chevron'), ('cross', '十字', 2, 'cross'), ('german', 'ドイツ式', 3, 'german4')):
    SIGHTS.append((f'scope_4x_{key}', f'4倍スコープ（{label}）', 4, 'scope', f'sights/scope4-{n}-{file_key}.svg', 'opt_prism_4x_combat',
                   [('steel_pipe', 1), ('quartz', 8), ('wire', 4), ('circuit_board', 1)]))
HIGH = (('mildot', 'ミルドット'), ('duplex', 'デュプレックス'), ('ladder', 'BDCラダー'))
for zoom in (5, 6, 7, 8):
    for key, label in HIGH:
        if zoom <= 6:
            mats = [('steel_pipe', 2), ('quartz', 10 if zoom == 5 else 12), ('circuit_board', 2), ('aluminum_casing', 2)]
        else:
            mats = [('steel_pipe', 2), ('quartz', 14 if zoom == 7 else 16), ('circuit_board', 2), ('crystal_oscillator', 1)]
        SIGHTS.append((f'scope_{zoom}x_{key}', f'{zoom}倍スコープ（{label}）', zoom, 'scope', f'sights/zoom-{zoom}x-{key}.svg', 'opt_sniper_6_24x', mats))

# マズル: noticeRange = 発砲で気づかれる距離（マス、何も付けないと60）。length = 銃口から伸びる長さ（m、見た目の大きさを合わせる）
MUZZLES = [
    ('muzzle_flash_hider', 'フラッシュハイダー', {'noticeRange': 45, 'flash': 0.4}, '見つかりにくさ小・マズルフラッシュ減少', 'muz_flash_birdcage', [('iron_plate', 3), ('screw', 6)]),
    ('muzzle_flash_3prong', '3叉フラッシュハイダー', {'noticeRange': 45, 'flash': 0.3, 'recoil': -0.03}, '見つかりにくさ小・マズルフラッシュ大きく減少', 'muz_flash_3prong', [('iron_plate', 3), ('screw', 8)]),
    ('muzzle_standard', '標準サプレッサー', {'noticeRange': 30, 'hipSpread': 0.15, 'suppressed': True}, '見つかりにくさ中・腰撃ち精度低下', 'muz_suppressor_rifle_qd', [('steel_pipe', 2), ('screw', 10)]),
    ('muzzle_cqb', '近接戦用サプレッサー', {'noticeRange': 30, 'suppressed': True}, '見つかりにくさ中', 'muz_suppressor_pistol_osprey', [('steel_pipe', 2), ('aluminum_casing', 2)]),
    ('muzzle_light', '軽量サプレッサー', {'noticeRange': 25, 'recoil': -0.1, 'hipSpread': 0.15, 'suppressed': True}, '見つかりにくさ大・反動の増え方減少・腰撃ち精度低下', 'muz_suppressor_pistol_osprey', [('aluminum_casing', 3), ('steel_pipe', 1)]),
    ('muzzle_long', 'ロングサプレッサー', {'noticeRange': 20, 'recoil': -0.1, 'hipSpread': 0.15, 'adsSpread': 0.1, 'suppressed': True}, '見つかりにくさ大・反動の増え方減少・腰撃ち精度低下・構え時のブレ増加', 'muz_suppressor_rifle_qd', [('steel_pipe', 4), ('aluminum_casing', 3), ('rubber', 2)]),
    ('muzzle_composite', '複合サプレッサー', {'noticeRange': 15, 'recoil': -0.2, 'hipSpread': 0.1, 'suppressed': True}, '見つかりにくさ大・反動減少・反動の増え方減少・腰撃ち精度低下', 'muz_suppressor_rifle_qd', [('steel_pipe', 4), ('aluminum_casing', 4), ('heat_sink', 1)]),
    ('muzzle_brake', 'マズルブレーキ', {'recoil': -0.1, 'flash': 1.3}, '反動軽減小（10％）・マズルフラッシュ増加', 'muz_brake_2port', [('steel_pipe', 1), ('screw', 6)]),
    ('muzzle_heavy_brake', '大型マズルブレーキ', {'recoil': -0.2, 'flash': 1.6, 'noticeRange': 70}, '反動軽減中（20％）・マズルフラッシュ増加・発砲音が遠くまで届く', 'muz_brake_tank_50cal', [('steel_pipe', 2), ('steel_beam', 2), ('screw', 8)]),
    ('muzzle_compensator', 'コンペンセイター', {'recoil': -0.15}, '反動軽減（15％）', 'muz_comp_pistol', [('iron_plate', 2), ('screw', 6)]),
    ('muzzle_choke', 'チョーク', {'pelletSpread': -0.25, 'fits': {'classes': ['shotgun']}}, '散弾の広がり減少（25％）', 'muz_choke_breacher', [('steel_pipe', 1), ('iron_rod', 2)]),
]

# バレル（仮値。仕様の5枠のうち、中身が決まっていない枠）
BARRELS = [
    ('barrel_long', 'ロングバレル', {'range': 0.25, 'aimSpeed': -0.1}, '射程25％延長・照準時間増加', None, [('steel_pipe', 2), ('steel_beam', 1)]),
    ('barrel_short', 'ショートバレル', {'range': -0.2, 'hipSpread': -0.15, 'aimSpeed': 0.05}, '腰撃ち精度向上・照準時間短縮・射程20％短縮', None, [('steel_pipe', 1), ('screw', 6)]),
    ('barrel_bayonet', '銃剣', {'hipSpread': -0.1, 'aimSpeed': -0.05, 'fits': {'handgun': False}}, '銃剣の突き（長押しで銃剣突撃）が使える・腰撃ちが安定する・照準時間増加', 'ext_bayonet_m9', [('steel_beam', 1), ('iron_rod', 1), ('wood', 1)]),
]

# アンダーバレル（反動軽減別）
RECOIL_CUT = {'small': 0.1, 'mid': 0.2, 'large': 0.3, 'xl': 0.4}
AIM_SPEED = {'small': 0.05, 'mid': 0.1, 'large': 0.15, 'xl': 0.2}
TIER_NAME = {'small': '小', 'mid': '中', 'large': '大', 'xl': '特大'}
TIER_MATS = {
    'small': [('iron_plate', 3), ('iron_rod', 2)],
    'mid': [('steel_pipe', 1), ('rubber', 2), ('screw', 6)],
    'large': [('steel_pipe', 2), ('aluminum_casing', 1), ('rubber', 2)],
    'xl': [('steel_pipe', 2), ('aluminum_casing', 2), ('rubber', 3), ('heat_sink', 1)],
}
# (id, 名前, 系統, 度合い, デメリット: m=移動中のADS精度低下 s=ADS中の移動速度低下, 構え速度上昇)
GRIPS = [
    ('grip_folding_vertical', '折りたたみバーティカルグリップ', 'vertical', 'small', 'm', 0),
    ('grip_alloy_vertical', '合金製バーティカルグリップ', 'vertical', 'small', '', 0),
    ('grip_ribbed_vertical', 'リブ付きバーティカルグリップ', 'vertical', 'mid', 'm', 0),
    ('grip_large_vertical', '大型バーティカルグリップ', 'vertical', 'large', 'sm', 0),
    ('grip_classic_vertical', '旧型バーティカルグリップ', 'vertical', 'xl', 'sm', 0),
    ('grip_folding_stubby', '折りたたみスタビーグリップ', 'stubby', 'small', 'm', 0),
    ('grip_ribbed_stubby', 'リブ付きスタビーグリップ', 'stubby', 'small', '', 0),
    ('grip_offset_stubby', 'オフセットスタビーグリップ', 'stubby', 'mid', 'm', 0),
    ('grip_stepped_stubby', '段付きスタビーグリップ', 'stubby', 'large', 'sm', 0),
    ('grip_slim_stubby', '薄型スタビーグリップ', 'stubby', 'xl', 'sm', 0),
    ('grip_adjustable_angled', '調整式アングルグリップ', 'angled', 'small', 'm', 0.1),
    ('grip_slim_angled', '細型アングルグリップ', 'angled', 'small', '', 0.1),
    ('grip_large_angled', '大型アングルグリップ', 'angled', 'mid', 'm', 0.2),
]
FAMILY_NAME = {'vertical': 'バーティカル', 'stubby': 'スタビー', 'angled': 'アングルド'}
FAMILY_MODEL = {'vertical': 'rail_vfg_tactical', 'stubby': 'rail_vfg_tactical', 'angled': 'rail_afg_angled'}
# サイド（銃の横。拳銃はフレームの下のレール）。IDはアンダーバレルの枠だったころのまま（セーブ互換）
SIDE_PARTS = [
    ('under_laser', 'レーザーサイト（赤）', {'laser': '#ff2a1f'}, '構えていなくても、レーザーの当たっている所へ弾が飛ぶ', 'rail_peq15_laser', [('wire', 4), ('quartz', 2), ('circuit_board', 1)]),
    ('under_laser_green', 'レーザーサイト（緑）', {'laser': '#2bff4a'}, '構えていなくても、レーザーの当たっている所へ弾が飛ぶ', 'rail_peq15_laser', [('wire', 4), ('quartz', 2), ('circuit_board', 1)]),
    ('under_flashlight', 'フラッシュライト', {'adsMoveSpread': -0.15, 'light': True}, '移動中のADS精度向上・前を照らす', 'rail_flashlight_wml', [('wire', 4), ('quartz', 2), ('iron_plate', 2)]),
]

# エルゴノミクス（Mod枠）
MODS = [
    ('mod_quick_mag', 'クイックマガジン', {'reloadSpeed': 0.15, 'fits': {'styles': ['mag', 'mag_ak'], 'handgun': False}}, '装填時間短縮（15％）', 'ext_mag_ar_30_window', [('aluminum_casing', 2), ('plastic', 2)]),
    ('mod_drum_mag', 'ドラムマガジン', {'magazine': 1.0, 'reloadSpeed': -0.3, 'aimSpeed': -0.1, 'fits': {'styles': ['mag'], 'handgun': False}}, 'マガジン容量2倍・装填時間増加・照準時間増加', 'ext_mag_ar_60_drum', [('steel_beam', 2), ('plastic', 3), ('screw', 10)]),
    ('mod_ak_drum', '大容量ドラム', {'magazine': 1.5, 'reloadSpeed': -0.4, 'aimSpeed': -0.15, 'fits': {'styles': ['mag_ak'], 'handgun': False}}, 'マガジン容量2.5倍・装填時間増加・照準時間増加', 'ext_mag_ak_75_drum', [('steel_beam', 3), ('screw', 12)]),
    ('mod_cheek_riser', 'チークライザー', {'adsSpread': -0.1, 'scopeFire': True, 'fits': {'classes': ['sniper', 'bolt']}}, '狙撃銃・ボルトアクションで覗いたまま撃てる・構え時のブレ減少', 'rail_cheek_riser', [('plastic', 2), ('rubber', 2), ('screw', 4)]),
]


def attachment_items_and_recipes():
    items, recipes = [], []

    def add(aid, name, slot, att, note, model, mats, hammers):
        att = {'slot': slot, **att}
        if model:
            att['model'] = model
        items.append({'id': aid, 'name': name, 'category': 'attachment', 'color': '#3a3f45', 'stackSize': 1, 'attachment': att, 'note': note})
        recipes.append(recipe(f'craft_{aid}', name, 'gun_workbench', 3, mats, [(aid, 1)], hammers))

    for sid, name, zoom, kind, svg, model, mats in SIGHTS:
        tier = {1: 0, 1.5: 1, 2: 1, 2.5: 2, 3: 2, 4: 2, 5: 3, 6: 3, 7: 4, 8: 4}[zoom]
        add(sid, name, 'sight', {'zoom': zoom, 'sightType': kind, 'reticle': svg}, f'サイト。倍率{zoom:g}倍', model, mats, 6 + tier * 3)
        items[-1]['color'] = ['#2a2f35', '#30363c', '#262b30', '#1e2226', '#181b1e'][tier]
    for i, (mid, name, effect, note, model, mats) in enumerate(MUZZLES):
        tail = f'。発砲に気づかれる距離{effect["noticeRange"]}マス' if 'noticeRange' in effect else ''
        add(mid, name, 'muzzle', effect, f'マズル。{note}{tail}', model, mats, 6 + min(i, 6) * 2)
    for i, (bid, name, effect, note, model, mats) in enumerate(BARRELS):
        add(bid, name, 'barrel', effect, f'バレル。{note}', model, mats, 8 + i * 2)
    for gid, name, family, tier, minus, raise_speed in GRIPS:
        effect = {'family': family, 'recoil': -RECOIL_CUT[tier]}
        notes = [f'反動軽減{TIER_NAME[tier]}（{int(RECOIL_CUT[tier] * 100)}％）']
        if family == 'stubby':
            effect['aimSpeed'] = AIM_SPEED[tier]
            notes.append('照準時間短縮')
        if family == 'angled':
            effect['aimSpeed'] = 0.05 if tier == 'small' else 0.1
            effect['raiseSpeed'] = raise_speed
            notes.append(f'構え速度上昇（{TIER_NAME[tier]}）・照準時間短縮')
        if 's' in minus:
            effect['adsMoveSpeed'] = -0.15
            notes.append('ADS中の移動速度低下')
        if 'm' in minus:
            effect['adsMoveSpread'] = 0.25
            notes.append('移動中のADS精度低下')
        hammers = 6 + list(RECOIL_CUT).index(tier) * 2
        add(gid, name, 'underbarrel', effect, f'アンダーバレル（{FAMILY_NAME[family]}）。' + '・'.join(notes), FAMILY_MODEL[family], TIER_MATS[tier], hammers)
    for uid, name, effect, note, model, mats in SIDE_PARTS:
        add(uid, name, 'side', effect, f'サイド。{note}', model, mats, 10)
    for i, (mid, name, effect, note, model, mats) in enumerate(MODS):
        add(mid, name, 'mod', effect, f'エルゴノミクス（Mod）。{note}', model, mats, 8 + i * 2)
    return items, recipes


def main():
    items_doc = json.load(open(ITEMS, encoding='utf-8'))
    recipes_doc = json.load(open(RECIPES, encoding='utf-8'))
    items = items_doc['items']

    def is_old_item(it):
        return it['id'] in OLD_ITEMS or it['id'] in PART_IDS or it['id'].startswith(('att_', 'gun_', 'ammo_', 'sight_', 'scope_', 'muzzle_', 'grip_', 'barrel_', 'under_', 'mod_'))
    gun_at = next((i for i, it in enumerate(items) if it['id'] in ('pistol', 'gun_m38', 'gun_p16')), len(items))
    kept = [it for it in items if not is_old_item(it)]
    insert_at = len([it for it in items[:gun_at] if not is_old_item(it)])
    # 種類ごとに登場年の順（仕様: 種類内を登場年順に並べ、登場年を表示する）
    order = list(CLASSES)
    rows = sorted(G, key=lambda r: (order.index(r[2]), r[9]))
    guns = [gun_item(row) for row in rows]
    ammo = []
    for aid, name, color, powder, _n, _rod, _count, icon in AMMO:
        users = [g['name'] for g in guns if g['equip']['ammo'] == aid]
        powder_name = '黒色火薬' if powder == 'black_powder' else '無煙火薬'
        ammo.append({'id': aid, 'name': name, 'category': 'ammo', 'color': color, 'stackSize': 100, 'iconModel': icon,
                     'note': f'{powder_name}の弾。' + '・'.join(users) + 'で使う。1発で1個使う'})
    powder_item = {'id': 'smokeless_powder', 'name': '無煙火薬', 'category': 'ammo', 'color': '#c9c2a8', 'stackSize': 100,
                   'note': '黒色火薬の次の火薬。混合機で硝酸と綿から作る（手作りはできない）。黒色火薬弾以外の弾の材料'}
    att_items, att_recipes = attachment_items_and_recipes()
    parts = [{'id': pid, 'name': name, 'category': 'basic_part', 'color': color, 'stackSize': 64,
              **({'note': PART_NOTES[pid]} if pid in PART_NOTES else {})} for pid, name, color, *_ in PARTS]
    items_doc['items'] = kept[:insert_at] + parts + guns + ammo + [powder_item] + att_items + kept[insert_at:]

    recipes = recipes_doc['recipes']

    def is_old_recipe(r):
        return r['id'] in OLD_RECIPES or r['id'] in PART_IDS or r['id'].startswith(('craft_att_', 'craft_gun_', 'ammo_', 'craft_ammo_', 'craft_sight_', 'craft_scope_',
                                                              'craft_muzzle_', 'craft_grip_', 'craft_barrel_', 'craft_under_', 'craft_mod_'))
    at = next((i for i, r in enumerate(recipes) if r['id'] in ('craft_pistol', 'craft_gun_m38', 'craft_gun_p16')), len(recipes))
    kept_r = [r for r in recipes if not is_old_recipe(r)]
    insert_r = len([r for r in recipes[:at] if not is_old_recipe(r)])
    new_r = [recipe(pid, name, 'constructor', seconds, [(src, need)], [(pid, count)], hammers)
             for pid, name, _color, seconds, src, need, count, hammers in PARTS]
    for row in rows:
        gid, name, cls = row[:3]
        hammers = int(10 + WEIGHT[cls] * 4)
        new_r.append(recipe(f'craft_{gid}', name, 'gun_workbench', round(3 + WEIGHT[cls], 1), gun_recipe_inputs(gid), [(gid, 1)], hammers))
    # 無煙火薬: 混合機で硝酸と綿から（2.33.0。手作りは無い）
    new_r.append(recipe('smokeless_powder', '無煙火薬', 'blender', 4, [('nitric_acid', 2), ('cotton', 2)], [('smokeless_powder', 4)]))
    for aid, name, _color, powder, amount, rod, count, _icon in AMMO:
        with_rod = [(powder, amount), ('iron_rod', rod)]
        if powder == 'black_powder':
            new_r.append(recipe(aid, name, 'assembler', 4, with_rod, [(aid, count)]))
            new_r.append(recipe(f'craft_{aid}', name, 'equipment_workshop', 2, with_rod, [(aid, count)], 4))
            continue
        cartridge = [('bullet_tip', count), ('cartridge_case', count), (powder, amount)]
        new_r.append(recipe(aid, name, 'manufacturer', 4, cartridge, [(aid, count)]))
        new_r.append(recipe(f'craft_{aid}', name, 'equipment_workshop', 2, cartridge, [(aid, count)], 4))
    new_r += att_recipes
    recipes_doc['recipes'] = kept_r[:insert_r] + new_r + kept_r[insert_r:]
    too_many = [r['id'] for r in recipes_doc['recipes'] if len(r['inputs']) > MAX_INPUTS]
    assert not too_many, f'素材が{MAX_INPUTS}つを超えるレシピ: {too_many}'

    ids = {it['id'] for it in items_doc['items']}
    for r in new_r:
        for entry in r['inputs'] + r['outputs']:
            assert entry['item'] in ids, (r['id'], entry['item'])
    assert len(guns) == 72, len(guns)
    assert len({g['equip']['model'] for g in guns}) == 72

    with open(ITEMS, 'w', encoding='utf-8') as f:
        f.write(json.dumps(items_doc, ensure_ascii=False, indent=2) + '\n')
    with open(RECIPES, 'w', encoding='utf-8') as f:
        f.write(json.dumps(recipes_doc, ensure_ascii=False, indent=2) + '\n')
    print(f'guns {len(guns)} ammo {len(ammo)} attachments {len(att_items)} recipes {len(new_r)}')


if __name__ == '__main__':
    main()
