#!/usr/bin/env python3
"""
gen-guns.py — 銃・弾薬・アタッチメント（銃とサイトの置き換え版、2026-12-10）のアイテムとレシピを
data/items/items.json と data/recipes/recipes.json に書き込む。何度実行しても同じ結果になる。

使い方: python3 tools/gen-guns.py
- 既存の銃（pistol / rifle / shotgun）・弾（bullet / shell）・旧アタッチメント（att_*）は消して、この表の物に置き換える。
- 数値の出どころは仕様書「銃とサイト-総合仕様.md」。射程・リロード秒数・弾の作り方の個数・アタッチメントの材料は仮値。
"""
import json
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
ITEMS = os.path.join(ROOT, 'data', 'items', 'items.json')
RECIPES = os.path.join(ROOT, 'data', 'recipes', 'recipes.json')

OLD_ITEMS = {'pistol', 'rifle', 'shotgun', 'bullet', 'shell'}
OLD_RECIPES = {'craft_pistol', 'craft_rifle', 'craft_shotgun', 'bullet', 'shell', 'craft_bullet', 'craft_shell'}

# ---- 弾薬（武器種類単位で8種） ----
# (id, 名前, 色, 黒色火薬, 鉄のロッド, できる数) 。作り方は旧「銃弾」「散弾シェル」と同じ並び（組立機と装備作業場）
AMMO = [
    ('ammo_ar', 'アサルトライフル弾', '#d6b04a', 1, 1, 10),
    ('ammo_br', 'バトルライフル弾', '#c99a3a', 2, 1, 10),
    ('ammo_smg', 'SMG弾', '#e0c070', 1, 1, 12),
    ('ammo_dmr', 'DMR弾', '#b8862e', 2, 1, 8),
    ('ammo_sniper', 'スナイパー弾', '#a87428', 2, 1, 5),
    ('ammo_shotgun', 'ショットガン弾', '#c8463c', 2, 1, 4),
    ('ammo_pistol', 'ピストル弾', '#e6cf8a', 1, 1, 12),
    ('ammo_revolver', 'リボルバー弾', '#d4b060', 1, 1, 8),
]
AMMO_OF = {'ar': 'ammo_ar', 'br': 'ammo_br', 'smg': 'ammo_smg', 'dmr': 'ammo_dmr', 'sniper': 'ammo_sniper',
           'shotgun': 'ammo_shotgun', 'pistol': 'ammo_pistol', 'revolver': 'ammo_revolver'}
CLASS_NAME = {'ar': 'アサルトライフル', 'br': 'バトルライフル', 'smg': 'SMG', 'dmr': 'DMR', 'sniper': 'スナイパーライフル',
              'shotgun': 'ショットガン', 'pistol': 'ピストル', 'revolver': 'リボルバー'}
# 射程（マス）。出典に無いので種類ごとの仮値
RANGE = {'ar': 34, 'br': 38, 'smg': 24, 'dmr': 50, 'sniper': 80, 'shotgun': 14, 'pistol': 22, 'revolver': 26}

# ---- 銃16種 ----
# id, 実装名, 種類, モデル, ダメージ, レート, 反動縦, 反動横, 腰, 精度, マガジン, 装填方式, 射撃モード, フェーズ, 材料, リロード秒数など
G = [
    ('m38', 'M38', 'ar', 'm38', 26, 830, 0.79, 41.4, 40, 20, 30, 'mag', 'auto', 3, [('steel_plate', 6), ('iron_rod', 4), ('plastic', 2)], {'reloadSeconds': 2.0}),
    ('ak214', 'AK-214', 'ar', 'akm', 20, 720, 0.51, 7.4, 47, 88, 30, 'mag_ak', 'auto', 4, [('steel_plate', 6), ('aluminum_sheet', 3), ('iron_rod', 4), ('plastic', 2)], {'reloadSeconds': 2.0}),
    ('scr17', 'SCR-17', 'br', 'scar', 35, 720, 1.16, 40.8, 40, 17, 20, 'mag', 'burst', 4, [('steel_plate', 6), ('aluminum_sheet', 4), ('plastic', 3)], {'reloadSeconds': 2.5}),
    ('ak6d', 'Ak 6D', 'br', 'akm', 35, 514, 0.85, 20, 40, 25, 20, 'mag_ak', 'auto', 4, [('steel_plate', 7), ('aluminum_sheet', 2), ('plastic', 2)], {'reloadSeconds': 2.3, 'tint': '#2e3032'}),
    ('mp46', 'MP-46', 'smg', 'mpx', 26, 830, 0.6, 31.7, 47, 30, 30, 'mag', 'auto', 3, [('steel_plate', 4), ('iron_rod', 3), ('wire', 4), ('plastic', 2)], {'reloadSeconds': 1.5}),
    ('mk22', 'Mk 22 EBR', 'dmr', 'mk14', 41, 257, 1.75, 8, 34, 65, 20, 'mag_ak', 'single', 4, [('steel_plate', 5), ('aluminum_sheet', 5), ('heat_sink', 1), ('plastic', 1)], {'reloadSeconds': 2.6}),
    ('svdt', 'SVD-T', 'dmr', 'mk14', 41, 300, 1.57, 10, 34, 55, 10, 'mag_ak', 'single', 5, [('steel_plate', 6), ('aluminum_sheet', 4), ('wood', 2), ('processor', 1)], {'reloadSeconds': 2.6, 'tint': '#4a3a2c'}),
    ('sv96', 'SV-96', 'sniper', 'kar98', 100, 38, 1.25, 10, 34, 100, 10, 'bolt_mag', 'single', 5, [('steel_plate', 7), ('aluminum_sheet', 3), ('wood', 3)], {'reloadSeconds': 3.0}),
    ('m2018', 'M2018 ESR', 'sniper', 'sniper', 100, 43, 1.5, 10, 34, 100, 5, 'bolt_mag', 'single', 6, [('steel_plate', 8), ('aluminum_sheet', 6), ('processor', 1), ('heat_sink', 2), ('plastic', 2)], {'reloadSeconds': 3.0}),
    ('rsr1', 'RSR-1', 'sniper', 'prc', 100, 38, 1.8, 12, 29, 100, 10, 'bolt_mag', 'single', 6, [('steel_plate', 8), ('aluminum_sheet', 8), ('processor', 2), ('memory', 1)], {'reloadSeconds': 3.0}),
    ('m37a1', 'M37A1', 'shotgun', 'mossberg', 134, 94, 3.61, 12, 40, 10, 8, 'tube_pump', 'single', 2, [('iron_plate', 6), ('iron_rod', 3), ('wood', 2)], {'perRoundSeconds': 0.5, 'openSeconds': 0.3, 'closeSeconds': 0.45}),
    ('m1018', 'M1018', 'shotgun', 'spas', 115, 200, 2.41, 15, 40, 10, 7, 'tube_semi', 'single', 3, [('steel_plate', 6), ('iron_rod', 4), ('plastic', 2)], {'perRoundSeconds': 0.45, 'openSeconds': 0.3, 'closeSeconds': 0.4}),
    ('ss12', 'SS-12', 'shotgun', 'dbs', 89, 150, 2.71, 15, 40, 6, 2, 'break', 'single', 2, [('wood', 2), ('iron_plate', 4), ('iron_rod', 2)], {'reloadSeconds': 2.2}),
    ('p16', 'P16', 'pistol', 'pistol9', 25, 400, 1.2, 15, 54, 49, 17, 'mag', 'single', 1, [('iron_plate', 4), ('iron_rod', 2)], {'reloadSeconds': 1.5}),
    ('m1911a3', 'M1911A3', 'pistol', 'deagle', 33, 327, 1.67, 12, 54, 54, 7, 'mag', 'single', 2, [('iron_plate', 5), ('iron_rod', 3)], {'reloadSeconds': 1.9}),
    ('mr44', 'MR-44', 'revolver', 'revolver', 66, 163, 6, 12, 54, 24, 6, 'cylinder', 'single', 1, [('iron_plate', 5), ('iron_rod', 3)], {'perRoundSeconds': 0.4, 'openSeconds': 0.6, 'closeSeconds': 0.35}),
]
STYLE_NAME = {'mag': 'マガジン交換', 'mag_ak': 'マガジン交換（AK式）', 'bolt_mag': 'ボルト＋マガジン', 'tube_pump': 'ポンプ＋1発ずつ',
              'tube_semi': '1発ずつ（セミオート）', 'break': '中折れ（2発）', 'cylinder': 'シリンダー（1発ずつ）'}
MODE_NAME = {'auto': 'フルオート', 'burst': 'バースト（3発）', 'single': '単発'}
COLORS = {'ar': '#3c4248', 'br': '#8a7350', 'smg': '#2f3338', 'dmr': '#3a3f44', 'sniper': '#4a4f38', 'shotgun': '#3d3a36', 'pistol': '#2c2f33', 'revolver': '#3b3530'}

# 材料の名前（仕様書）→ アイテムID
MATERIAL = {'steel_plate': 'steel_beam', 'aluminum_sheet': 'aluminum_casing'}


def spread_hip(hip):
    """腰撃ちの点数（0〜100、高いほど正確）→ ばらつき（度）"""
    return round((100 - hip) / 100 * 12, 2)


def spread_ads(ads):
    """精度の点数（0〜100）→ 構えたときのばらつき（度）"""
    return round((100 - ads) / 100 * 4, 2)


def gun_item(row):
    gid, name, cls, model, dmg, rpm, rv, rh, hip, ads, mag, style, mode, phase, mats, extra = row
    equip = {
        'type': 'shotgun' if cls == 'shotgun' else ('auto' if mode == 'auto' else 'single'),
        'gunClass': cls,
        'model': model,
        'fireMode': mode,
        'damage': dmg,
        'rpm': rpm,
        'cooldownSeconds': round(60 / rpm, 4),
        'range': RANGE[cls],
        'recoil': {'vertical': rv, 'horizontal': rh},
        'spreadHip': spread_hip(hip),
        'spreadAds': spread_ads(ads),
        'spreadDegrees': spread_hip(hip),
        'ammo': AMMO_OF[cls],
        'magazine': mag,
        'reloadStyle': style,
        'slots': {'muzzle': 1, 'underbarrel': 1, 'sight': 1},
    }
    if mode == 'burst':
        equip['burst'] = 3
        equip['burstGapSeconds'] = 0.35
    if cls == 'shotgun':
        equip['pellets'] = 8
        equip['pelletSpread'] = 10 if gid != 'ss12' else 8
        equip['falloffRange'] = 7
    if style == 'bolt_mag':
        equip['boltAction'] = True
    if style == 'tube_pump':
        equip['pumpAction'] = True
    if cls in ('pistol', 'revolver'):
        equip['handgun'] = True
    for key, value in extra.items():
        if key == 'tint':
            equip['tint'] = value
        else:
            equip[key] = value
    note = f"{CLASS_NAME[cls]}。{MODE_NAME[mode]}・{STYLE_NAME[style]}。ダメージ{dmg}・レート{rpm}・マガジン{mag}"
    return {'id': f'gun_{gid}', 'name': name, 'category': 'equipment', 'color': COLORS[cls], 'stackSize': 1, 'equip': equip, 'note': note}


def recipe(rid, name, building, seconds, inputs, outputs, hammers=None, phase=None):
    out = {'id': rid, 'name': name, 'building': building, 'seconds': seconds,
           'inputs': [{'item': MATERIAL.get(i, i), 'amount': a} for i, a in inputs],
           'outputs': [{'item': i, 'amount': a} for i, a in outputs]}
    if hammers is not None:
        out['handcraftHammers'] = hammers
    if phase is not None:
        out['phase'] = phase
    return out


# ---- サイト（38種。見た目は sights/*.svg） ----
SIGHTS = []
for key, label in (('aperture', 'アパーチャー'), ('notch', 'ノッチ'), ('pistol', 'ピストル型')):
    n = {'aperture': 1, 'notch': 2, 'pistol': 3}[key]
    SIGHTS.append((f'sight_iron_{key}', f'アイアンサイト（{label}）', 1, 'iron', f'sights/iron-{n}-{key}.svg', 1, [('iron_plate', 2), ('screw', 4)]))
for key, label, n in (('dot', '点', 1), ('circle', '点＋円', 2), ('cross', '十字', 3)):
    SIGHTS.append((f'sight_reddot_{key}', f'レッドドット（{label}）', 1, 'window', f'sights/reddot-{n}-{key}.svg', 1 if key == 'dot' else 2,
                   [('iron_plate', 2), ('wire', 4), ('quartz', 2)]))
for key, label, n in (('ring', '円', 1), ('twodot', '2点', 2)):
    SIGHTS.append((f'sight_holo_{key}', f'ホロサイト（{label}）', 1, 'window', f'sights/holo-{n}-{key}.svg', 2, [('iron_plate', 3), ('wire', 6), ('quartz', 4)]))
LOW = (('cross', '十字'), ('chevron', 'シェブロン'), ('german', 'ドイツ式'))
for zoom, tag in ((1.5, '1.5x'), (2, '2x'), (2.5, '2.5x'), (3, '3x')):
    phase = 3 if zoom <= 2 else 4
    quartz = {1.5: 4, 2: 5, 2.5: 6, 3: 7}[zoom]
    for key, label in LOW:
        mats = [('steel_pipe', 1), ('quartz', quartz), ('wire', 4)] + ([('circuit_board', 1)] if phase >= 4 else [])
        SIGHTS.append((f'scope_{tag.replace(".", "_")}_{key}', f'{zoom:g}倍スコープ（{label}）', zoom, 'scope', f'sights/zoom-{tag}-{key}.svg', phase, mats))
for key, label, n, file_key in (('chevron', 'シェブロン', 1, 'chevron'), ('cross', '十字', 2, 'cross'), ('german', 'ドイツ式', 3, 'german4')):
    SIGHTS.append((f'scope_4x_{key}', f'4倍スコープ（{label}）', 4, 'scope', f'sights/scope4-{n}-{file_key}.svg', 4,
                   [('steel_pipe', 1), ('quartz', 8), ('wire', 4), ('circuit_board', 1)]))
HIGH = (('mildot', 'ミルドット'), ('duplex', 'デュプレックス'), ('ladder', 'BDCラダー'))
for zoom in (5, 6, 7, 8):
    phase = 5 if zoom <= 6 else 6
    for key, label in HIGH:
        if phase == 5:
            mats = [('steel_pipe', 2), ('quartz', 10 if zoom == 5 else 12), ('circuit_board', 2), ('aluminum_sheet', 2)]
        else:
            mats = [('steel_pipe', 2), ('quartz', 14 if zoom == 7 else 16), ('circuit_board', 2), ('crystal_oscillator', 1)]
        SIGHTS.append((f'scope_{zoom}x_{key}', f'{zoom}倍スコープ（{label}）', zoom, 'scope', f'sights/zoom-{zoom}x-{key}.svg', phase, mats))

# ---- マズル（見つかりにくさ別） ----
# noticeRange = 発砲で気づかれる距離（マス、何も付けないと60）
MUZZLES = [
    ('muzzle_flash_hider', 'フラッシュハイダー', 2, {'noticeRange': 45, 'flash': 0.4}, '見つかりにくさ小・マズルフラッシュ減少', [('iron_plate', 3), ('screw', 6)]),
    ('muzzle_standard', '標準サプレッサー', 3, {'noticeRange': 30, 'hipSpread': 0.15}, '見つかりにくさ中・腰撃ち精度低下', [('steel_pipe', 2), ('screw', 10)]),
    ('muzzle_cqb', '近接戦用サプレッサー', 4, {'noticeRange': 30}, '見つかりにくさ中', [('steel_pipe', 2), ('aluminum_sheet', 2)]),
    ('muzzle_light', '軽量サプレッサー', 4, {'noticeRange': 25, 'recoil': -0.05, 'recoilRecovery': 0.25, 'hipSpread': 0.15}, '見つかりにくさ大・反動の増え方減少・反動の戻り向上・腰撃ち精度低下', [('aluminum_sheet', 3), ('steel_pipe', 1)]),
    ('muzzle_long', 'ロングサプレッサー', 5, {'noticeRange': 20, 'recoil': -0.05, 'recoilRecovery': 0.25, 'hipSpread': 0.15, 'adsSpread': 0.1}, '見つかりにくさ大・反動の増え方減少・反動の戻り向上・腰撃ち精度低下・構え時のブレ増加', [('steel_pipe', 4), ('aluminum_sheet', 3), ('rubber', 2)]),
    ('muzzle_composite', '複合サプレッサー', 6, {'noticeRange': 15, 'recoil': -0.15, 'recoilRecovery': 0.25, 'hipSpread': 0.1}, '見つかりにくさ大・反動減少・反動の増え方減少・反動の戻り向上・腰撃ち精度低下', [('steel_pipe', 4), ('aluminum_sheet', 4), ('heat_sink', 1)]),
]

# ---- アンダーバレル（反動軽減別） ----
RECOIL_CUT = {'small': 0.1, 'mid': 0.2, 'large': 0.3, 'xl': 0.4}
AIM_SPEED = {'small': 0.05, 'mid': 0.1, 'large': 0.15, 'xl': 0.2}
TIER_NAME = {'small': '小', 'mid': '中', 'large': '大', 'xl': '特大'}
TIER_PHASE = {'small': 2, 'mid': 3, 'large': 4, 'xl': 5}
TIER_MATS = {
    'small': [('iron_plate', 3), ('iron_rod', 2)],
    'mid': [('steel_pipe', 1), ('rubber', 2), ('screw', 6)],
    'large': [('steel_pipe', 2), ('aluminum_sheet', 1), ('rubber', 2)],
    'xl': [('steel_pipe', 2), ('aluminum_sheet', 2), ('rubber', 3), ('heat_sink', 1)],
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


def attachment_items_and_recipes():
    items, recipes = [], []
    for sid, name, zoom, kind, svg, phase, mats in SIGHTS:
        att = {'slot': 'sight', 'zoom': zoom, 'sightType': kind, 'reticle': svg}
        tier = {1: 0, 1.5: 1, 2: 1, 2.5: 2, 3: 2, 4: 2, 5: 3, 6: 3, 7: 4, 8: 4}[zoom]
        color = ['#2a2f35', '#30363c', '#262b30', '#1e2226', '#181b1e'][tier]
        items.append({'id': sid, 'name': name, 'category': 'attachment', 'color': color, 'stackSize': 1, 'attachment': att,
                      'note': f'サイト。倍率{zoom:g}倍'})
        recipes.append(recipe(f'craft_{sid}', name, 'gun_workbench', 3, mats, [(sid, 1)], 6 + tier * 3, phase))
    for mid, name, phase, effect, note, mats in MUZZLES:
        items.append({'id': mid, 'name': name, 'category': 'attachment', 'color': '#3a3f45', 'stackSize': 1,
                      'attachment': {'slot': 'muzzle', **effect}, 'note': f'マズル。{note}。発砲に気づかれる距離{effect["noticeRange"]}マス'})
        recipes.append(recipe(f'craft_{mid}', name, 'gun_workbench', 3, mats, [(mid, 1)], 6 + (phase - 2) * 2, phase))
    for gid, name, family, tier, minus, raise_speed in GRIPS:
        effect = {'recoil': -RECOIL_CUT[tier]}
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
        items.append({'id': gid, 'name': name, 'category': 'attachment', 'color': '#4a4f55', 'stackSize': 1,
                      'attachment': {'slot': 'underbarrel', 'family': family, **effect}, 'note': f'アンダーバレル（{FAMILY_NAME[family]}）。' + '・'.join(notes)})
        recipes.append(recipe(f'craft_{gid}', name, 'gun_workbench', 3, TIER_MATS[tier], [(gid, 1)], 6 + (TIER_PHASE[tier] - 2) * 2, TIER_PHASE[tier]))
    return items, recipes


def main():
    items_doc = json.load(open(ITEMS, encoding='utf-8'))
    recipes_doc = json.load(open(RECIPES, encoding='utf-8'))
    items = items_doc['items']
    # 置き換える物を消す（入っていた位置に新しい物を入れる）
    def is_old_item(it):
        return it['id'] in OLD_ITEMS or it['id'].startswith(('att_', 'gun_', 'ammo_', 'sight_', 'scope_', 'muzzle_', 'grip_'))
    gun_at = next((i for i, it in enumerate(items) if it['id'] in ('pistol', 'gun_m38')), len(items))
    kept = [it for i, it in enumerate(items) if not is_old_item(it)]
    insert_at = len([it for it in items[:gun_at] if not is_old_item(it)])
    guns = [gun_item(row) for row in G]
    ammo = [{'id': aid, 'name': name, 'category': 'ammo', 'color': color, 'stackSize': 100,
             'note': '・'.join(f'{r[1]}' for r in G if AMMO_OF[r[2]] == aid) + 'の弾。1発で1個使う'} for aid, name, color, *_ in AMMO]
    att_items, att_recipes = attachment_items_and_recipes()
    items_doc['items'] = kept[:insert_at] + guns + ammo + att_items + kept[insert_at:]

    recipes = recipes_doc['recipes']
    def is_old_recipe(r):
        return r['id'] in OLD_RECIPES or r['id'].startswith(('craft_att_', 'craft_gun_', 'ammo_', 'craft_ammo_', 'craft_sight_', 'craft_scope_', 'craft_muzzle_', 'craft_grip_'))
    at = next((i for i, r in enumerate(recipes) if r['id'] in ('craft_pistol', 'craft_gun_m38')), len(recipes))
    kept_r = [r for r in recipes if not is_old_recipe(r)]
    insert_r = len([r for r in recipes[:at] if not is_old_recipe(r)])
    new_r = []
    for row in G:
        gid, name, *_rest = row
        phase, mats = row[13], row[14]
        hammers = 12 + phase * 3
        new_r.append(recipe(f'craft_gun_{gid}', name, 'gun_workbench', 4 + phase * 0.5, mats, [(f'gun_{gid}', 1)], hammers, phase))
    for aid, name, _color, powder, rod, count in AMMO:
        new_r.append(recipe(f'ammo_{aid[5:]}', name, 'assembler', 4, [('black_powder', powder), ('iron_rod', rod)], [(aid, count)]))
        new_r.append(recipe(f'craft_{aid}', name, 'equipment_workshop', 2, [('black_powder', powder), ('iron_rod', rod)], [(aid, count)], 4))
    new_r += att_recipes
    recipes_doc['recipes'] = kept_r[:insert_r] + new_r + kept_r[insert_r:]

    # 存在しない材料が無いか
    ids = {it['id'] for it in items_doc['items']}
    for r in new_r:
        for entry in r['inputs'] + r['outputs']:
            assert entry['item'] in ids, (r['id'], entry['item'])

    with open(ITEMS, 'w', encoding='utf-8') as f:
        f.write(json.dumps(items_doc, ensure_ascii=False, indent=2) + '\n')
    with open(RECIPES, 'w', encoding='utf-8') as f:
        f.write(json.dumps(recipes_doc, ensure_ascii=False, indent=2) + '\n')
    print(f'guns {len(guns)} ammo {len(ammo)} attachments {len(att_items)} recipes {len(new_r)}')


if __name__ == '__main__':
    main()
