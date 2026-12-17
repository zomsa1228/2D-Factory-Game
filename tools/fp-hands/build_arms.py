"""一人称の腕と手袋の手（右・左）を Blender で作り、assets/fpArmsData.js に書き出す。

使い方: python build_arms.py <出力 .js>   （pip の bpy モジュールで動く。Blender 本体なら blender -b -P build_arms.py -- <出力>）
骨の名前は RGB MoCap（ViDiHand2）の一人称の書き出しと同じ（UpperArm, Forearm, Wrist, Thumb1..3, Index1..3, …）。
撮った動きの FBX をそのまま当てはめられるようにするため。
座標: Blender（右手系・Z上）で 手首が原点・指先が +Y・手のひらが下（-Z）・右手の親指が -X。
書き出すときに Babylon（左手系・Y上）へ (x, y, z) → (x, z, y) で直す。骨の向きは Z が骨の先、Y が手の甲側、X が曲げる軸。
"""
import sys, json, math
import bpy, bmesh
import numpy as np
from mathutils import Vector

OUT = sys.argv[-1]

# ---- 骨の点（m）。手は大人の手袋の大きさ ----
SHOULDER = Vector((0.0, -0.56, 0.0))
ELBOW = Vector((0.0, -0.27, 0.0))
WRIST = Vector((0.0, 0.0, 0.0))
FINGERS = {
    # 名前: (付け根の位置, 3節の長さ, 太さ（半径）, 横の開き)
    'Index': (Vector((-0.027, 0.093, 0.0)), (0.042, 0.025, 0.021), 0.0098, -0.06),
    'Middle': (Vector((-0.008, 0.097, 0.001)), (0.046, 0.029, 0.022), 0.0102, 0.0),
    'Ring': (Vector((0.011, 0.093, 0.0)), (0.043, 0.027, 0.021), 0.0096, 0.05),
    'Pinky': (Vector((0.028, 0.085, -0.002)), (0.034, 0.021, 0.019), 0.0085, 0.12),
}
THUMB_ROOT = Vector((-0.022, 0.022, -0.008))
THUMB_DIR = Vector((-0.62, 0.74, -0.26)).normalized()
THUMB_LEN = (0.038, 0.032, 0.027)
THUMB_R = 0.0115

# 色はキャラの立ち絵に合わせる（2026-12-17）: 白いシャツを肘の下でまくり、前腕は素肌、茶色い革の長手袋（口にベルト）
GLOVE = (0.40, 0.24, 0.16)       # 革の手袋
GLOVE_DARK = (0.27, 0.15, 0.10)  # 手袋の口の縁
STRAP = (0.22, 0.13, 0.08)       # 手袋の口・二の腕のベルト
SKIN = (0.96, 0.80, 0.69)        # 前腕の素肌
SLEEVE = (0.90, 0.87, 0.80)      # 白いシャツ
SLEEVE_FOLD = (0.80, 0.76, 0.68)  # まくった袖口


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def bones_def():
    """(名前, 親, 頭, 尾)"""
    out = [('UpperArm', None, SHOULDER, ELBOW), ('Forearm', 'UpperArm', ELBOW, WRIST)]
    out.append(('Wrist', 'Forearm', WRIST, FINGERS['Middle'][0].copy()))
    for name, (root, lens, _r, spread) in FINGERS.items():
        d = Vector((math.sin(spread), math.cos(spread), 0.0))
        p = root.copy()
        parent = 'Wrist'
        for i, ln in enumerate(lens):
            q = p + d * ln
            out.append((f'{name}{i + 1}', parent, p.copy(), q.copy()))
            parent = f'{name}{i + 1}'
            p = q
    p = THUMB_ROOT.copy()
    parent = 'Wrist'
    for i, ln in enumerate(THUMB_LEN):
        q = p + THUMB_DIR * ln
        out.append((f'Thumb{i + 1}', parent, p.copy(), q.copy()))
        parent = f'Thumb{i + 1}'
        p = q
    return out


def build_mesh(bdefs):
    """スキンモディファイアで1枚の曲面にする（部品の寄せ集めにしない）"""
    mesh = bpy.data.meshes.new('arm')
    obj = bpy.data.objects.new('arm', mesh)
    bpy.context.collection.objects.link(obj)
    verts, edges, radii = [], [], []

    def add(p, rx, ry=None):
        verts.append(tuple(p))
        radii.append((rx, ry if ry is not None else rx))
        return len(verts) - 1

    # 腕（肩 → 肘 → 袖口 → 手袋の口 → 手首）。半径は (横, 縦)
    chain = [
        (SHOULDER + Vector((0, -0.02, 0)), 0.058, 0.055),
        (SHOULDER + Vector((0, 0.06, 0)), 0.054, 0.05),
        (Vector((0, -0.335, 0)), 0.05, 0.047),     # 二の腕のベルト
        (ELBOW + Vector((0, -0.03, 0)), 0.047, 0.044),
        (ELBOW + Vector((0, 0.035, 0)), 0.05, 0.046),   # まくった袖（ふくらみ）
        (Vector((0, -0.212, 0)), 0.05, 0.046),
        (Vector((0, -0.196, 0)), 0.038, 0.034),    # 前腕（素肌）
        (Vector((0, -0.15, 0)), 0.036, 0.032),
        (Vector((0, -0.118, 0)), 0.041, 0.036),    # 手袋の口（広がった長手袋）
        (Vector((0, -0.09, 0)), 0.042, 0.037),     # 口のベルト
        (Vector((0, -0.06, 0)), 0.037, 0.031),
        (Vector((0, -0.02, 0)), 0.03, 0.022),
        (WRIST, 0.031, 0.02),
    ]
    prev = None
    for p, rx, ry in chain:
        i = add(p, rx, ry)
        if prev is not None:
            edges.append((prev, i))
        prev = i
    wrist_i = prev
    # 手のひら: 手首 → 手のひらの中 → 各指の付け根
    palm = add(Vector((0.002, 0.045, -0.002)), 0.041, 0.02)
    edges.append((wrist_i, palm))
    for name, (root, lens, r, spread) in FINGERS.items():
        d = Vector((math.sin(spread), math.cos(spread), 0.0))
        knuckle = add(root - d * 0.012, r * 1.25, r * 1.05)
        edges.append((palm, knuckle))
        p = root.copy()
        prev = knuckle
        for k, ln in enumerate(lens):
            # 節ごとに少し細く、関節は少しふくらむ
            mid = add(p + d * (ln * 0.5), r * (1.0 - 0.07 * k), r * (0.92 - 0.07 * k))
            edges.append((prev, mid))
            p = p + d * ln
            end_r = r * (0.98 - 0.08 * k) if k < 2 else r * 0.7
            end = add(p - (d * r * 0.55 if k == 2 else Vector()), end_r, end_r * 0.9)
            edges.append((mid, end))
            prev = end
    # 親指（付け根のふくらみ＝母指球から）
    ball = add(THUMB_ROOT + Vector((0.006, 0.01, -0.006)), 0.019, 0.016)
    edges.append((wrist_i, ball))
    p = THUMB_ROOT.copy()
    prev = ball
    for k, ln in enumerate(THUMB_LEN):
        mid = add(p + THUMB_DIR * (ln * 0.5), THUMB_R * (1.05 - 0.08 * k), THUMB_R * (0.9 - 0.06 * k))
        edges.append((prev, mid))
        p = p + THUMB_DIR * ln
        end = add(p - (THUMB_DIR * THUMB_R * 0.55 if k == 2 else Vector()), THUMB_R * (0.92 - 0.1 * k) if k < 2 else THUMB_R * 0.72)
        edges.append((mid, end))
        prev = end
    mesh.from_pydata(verts, edges, [])
    mesh.update()
    skin = obj.modifiers.new('skin', 'SKIN')
    skin.use_smooth_shade = True
    sv = mesh.skin_vertices[0].data
    for i, (rx, ry) in enumerate(radii):
        sv[i].radius = (rx, ry)
    sv[0].use_root = True
    sub = obj.modifiers.new('sub', 'SUBSURF')
    sub.levels = 1
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target='MESH')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.object.mode_set(mode='OBJECT')
    return obj


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(1e-9, ab.length_squared)))
    return (p - (a + ab * t)).length, t


def weights_for(p, bdefs):
    """骨の線分までの距離で重みを付ける（近い3本、なめらかに）"""
    ds = []
    for bi, (name, _parent, h, t) in enumerate(bdefs):
        d, s = seg_dist(p, h, t)
        if name == 'Wrist':
            # 手のひらは手首の骨。手のひらの広がりの分、距離を短く見る
            d *= 0.45
        if name in ('UpperArm', 'Forearm'):
            d *= 0.7
        ds.append((d, bi))
    ds.sort()
    best = ds[:3]
    w = [1.0 / max(1e-6, d) ** 4 for d, _ in best]
    s = sum(w)
    return [(bi, wi / s) for (d, bi), wi in zip(best, w) if wi / s > 0.02]


def color_for(p):
    y = p.y
    if -0.352 < y < -0.318:
        return STRAP
    if y < -0.232:
        return SLEEVE
    if y < -0.2:
        return SLEEVE_FOLD
    if y < -0.124:
        return SKIN
    if y < -0.108:
        return GLOVE_DARK
    if -0.1 < y < -0.08:
        return STRAP  # 口のベルト
    return GLOVE


def to_bab(v):
    return [round(v[0], 5), round(v[2], 5), round(v[1], 5)]


def bone_frame(h, t):
    """Blender 側の骨の向き（列: X=曲げ軸, Y=骨の先, Z=甲側）"""
    y = (t - h).normalized()
    up = Vector((0, 0, 1))
    x = y.cross(up)
    if x.length < 1e-6:
        x = Vector((1, 0, 0))
    x.normalize()
    z = x.cross(y).normalized()
    m = np.eye(4)
    m[:3, 0] = x
    m[:3, 1] = y
    m[:3, 2] = z
    m[:3, 3] = h
    return m


P = np.eye(4)[[0, 2, 1, 3]]  # y と z を入れ替える


def export(obj, bdefs, mirror):
    me = obj.data
    names = [b[0] for b in bdefs]
    frames = {}
    for name, _parent, h, t in bdefs:
        frames[name] = P @ bone_frame(h, t) @ P
    bones = []
    for name, parent, _h, _t in bdefs:
        local = frames[name] if parent is None else np.linalg.inv(frames[parent]) @ frames[name]
        if mirror:
            pass
        bones.append({'name': name, 'parent': names.index(parent) if parent else -1,
                      'matrix': [round(float(x), 6) for x in local.flatten(order='F')]})
    pos, nor, col, mi, mw = [], [], [], [], []
    me.calc_loop_triangles()
    for v in me.vertices:
        p = v.co
        pos += to_bab(p)
        nor += to_bab(v.normal)
        c = color_for(p)
        col += [round(c[0], 3), round(c[1], 3), round(c[2], 3)]
        ws = weights_for(p, bdefs)[:4]
        ws += [(0, 0.0)] * (4 - len(ws))
        mi += [bi for bi, _ in ws]
        mw += [round(w, 4) for _, w in ws]
    idx = []
    for tri in me.loop_triangles:
        a, b, c = tri.vertices
        idx += [a, c, b]  # 左手系へ直したので巻き順を逆に
    return {'bones': bones, 'positions': pos, 'normals': nor, 'colors': col, 'indices': idx,
            'matricesIndices': mi, 'matricesWeights': mw}


clear()
bd = bones_def()
obj = build_mesh(bd)
right = export(obj, bd, False)
print('ARM verts', len(right['positions']) // 3, 'tris', len(right['indices']) // 3)
with open(OUT, 'w', encoding='utf-8') as f:
    f.write('// 一人称の腕と手袋の手（右手）。tools/fp-hands/build_arms.py が生成（Blender のスキンモディファイア）。\n')
    f.write('// 骨の名前は RGB MoCap（ViDiHand2）の一人称の書き出しと同じ。左手はゲーム側で鏡に映して作る。\n')
    f.write('export default ')
    json.dump(right, f, separators=(',', ':'))
    f.write(';\n')
