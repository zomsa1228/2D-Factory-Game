"""一人称の腕の形（3D Builds の部品）。立ち絵に合わせた右腕を書き出す。
既定は見せる用（開いた手と握った手）、--rest はゲーム用（指をまっすぐ伸ばした手の1本だけ。骨を入れて曲げる元）。
座標: 手首が原点、指先が +Y、手の甲が +Z、親指が -X。単位 mm。骨の位置は肩 -560・ひじ -270。
使い方: python3 arm_shape.py <project フォルダ> [--rest]"""
import math, os, sys, random
import numpy as np
R = sys.argv[1]; os.makedirs(R, exist_ok=True)
def n(v):
    s = f'{float(v):.2f}'.rstrip('0').rstrip('.')
    return '0' if s in ('-0', '0', '') else s + ' mm'
V = lambda p: '[' + ', '.join(n(c) for c in p) + ']'
L = lambda ps: '[' + ', '.join(V(p) for p in ps) + ']'
D = lambda d: n(d) if np.isscalar(d) else '[' + ', '.join(n(x) if np.isscalar(x) else V(x) for x in d) + ']'
def opt(k):
    o = ''
    for a, b in k.items():
        o += f', {a}: ' + (V(b) if a in ('at', 'toward') else n(b))
    return o
ball = lambda at, d, **k: f'ball({V(at)}, d: {D(d)}{opt(k)})'
limb = lambda ps, d, **k: f'limb({L(ps)}, d: {D(d)}{opt(k)})'
raise_ = lambda s, by, **k: f'raise({s}, by: {n(by)}{opt(k)})'
group = lambda items, **k: 'group([\n      ' + ',\n      '.join(items) + f'\n    ]{opt(k)})'
def sculpt(name, items, blend, detail, why):
    return f'  // {why}\n  {name} = sculpt([\n    ' + ',\n    '.join(items) + f'\n  ], blend: {n(blend)}, detail: {n(detail)})\n'
def sew(name, curves, why):
    return f'  // {why}\n  {name} = sew([[\n      ' + ',\n      '.join(L(c) for c in curves) + '\n    ]])\n'
FR = '  frame o = place(origin: [0, 0, 0], z: [0, 1, 0], x: [1, 0, 0])\n'
def part(fn, title, color, body):
    open(f'{R}/{fn}.part.txt', 'w').write(f'partdown 3\npart "{title}" {{\n  material "PLA"\n  color "{color}"\n  made by print\n  or made by print(process: "SLA"), material "Standard resin" (density: 1180 kg/m3)\n\n{body}{FR}}}\n')
def ring(y, rx, rz, m=16, wob=0, seed=0, cz=0, tilt=0):
    rnd = random.Random(seed); ph = [rnd.uniform(0, 6.3) for _ in range(3)]
    out = []
    for i in range(m + 1):
        t = 2 * math.pi * (i % m) / m
        w = 1 + wob * (math.sin(2 * t + ph[0]) + .7 * math.sin(3 * t + ph[1]) + .5 * math.sin(5 * t + ph[2])) / 2
        out.append((rx * w * math.cos(t), y + tilt * math.sin(t + ph[0]), cz + rz * w * math.sin(t)))
    return out

# ---- 腕の太さ（y ごとの 横, 縦 の半径） ----
SKIN = [(-275, 38, 36), (-250, 39, 35.5), (-215, 38, 33), (-170, 33.5, 28.5), (-120, 28.5, 23.5), (-60, 26, 20), (-10, 26, 18.5)]
def arm_at(y):
    ys = [s[0] for s in SKIN]
    return np.interp(y, ys, [s[1] for s in SKIN]), np.interp(y, ys, [s[2] for s in SKIN])

def sleeve():
    it = [limb([(0, -556, 0), (0, -500, 0), (0, -420, 0), (0, -345, 0), (0, -300, 0), (0, -262, 0)],
               [(104, 8, 100), (106, 40, 102), (100, 40, 97), (92, 40, 90), (100, 40, 97), (98, 30, 94)])]
    rnd = random.Random(5); folds = []
    # 帯の上下に寄るしわと、ひじへ向かう斜めのしわ
    for y0, y1, k in ((-364, -405, 9), (-312, -286, 9)):
        for i in range(k):
            t = 2 * math.pi * (i + rnd.uniform(-.25, .25)) / k; dt = rnd.uniform(-.35, .35); e = rnd.uniform(.6, 1.15)
            pts = [(50 * math.cos(t + dt * s), y0 + (y1 - y0) * e * s, 48 * math.sin(t + dt * s)) for s in (0, .35, .7, 1)]
            folds.append(limb(pts, [15, 17, 13, 8]))
    for t0, y0, sw, ln in ((.6, -540, 1.1, 110), (2.1, -470, -.9, 95), (3.4, -545, .9, 130), (4.7, -460, 1.0, 80), (5.6, -520, -.8, 90)):
        folds.append(limb([(52 * math.cos(t0 + sw * s), y0 + ln * s, 50 * math.sin(t0 + sw * s)) for s in (0, .25, .5, .75, 1)], [8, 16, 20, 16, 8]))
    it.append(f'group([\n      ' + ',\n      '.join(folds) + '\n    ], on_surface: -4.2 mm, blend: 13 mm)')
    b = sculpt('sleeve', it, 6, 1.1, 'Loose shirt sleeve, gathered at the strap and at the elbow')
    part('sleeve', 'シャツのそで', '#e9e0cd', b)
    # まくったそで口: 重なった折り返し3枚
    cu = []
    for j, (y, rx, rz, w, th, wob) in enumerate(((-270, 49, 47, 34, 13, .05), (-254, 52, 50, 32, 12, .07), (-238, 50.5, 48, 24, 10, .07))):
        cu.append(limb(ring(y, rx, rz, 18, wob, 11 + j, tilt=3.5 - 2.5 * j), [(th, w, th)]))
    folds = []
    for t, y, sw, ln in ((.2, -282, .5, 34), (.9, -240, .6, -30), (1.7, -280, .55, 40), (2.6, -236, .5, -34), (3.3, -282, .6, 42), (4.2, -240, .55, -30), (5.0, -278, .6, 38), (5.7, -238, .5, -32)):
        folds.append(limb([(58 * math.cos(t + sw * q), y + ln * q, 56 * math.sin(t + sw * q)) for q in (0, .33, .66, 1)], [6, 12, 11, 5]))
    cu.append('group([\n      ' + ',\n      '.join(folds) + '\n    ], on_surface: -3 mm, blend: 8 mm)')
    b = sculpt('cuff', cu, 1.6, .8, 'Cuff rolled up three times above the forearm')
    part('cuff', 'まくったそで口', '#f0e8d8', b)

def forearm():
    it = [limb([(0, y, 0) for y, *_ in SKIN], [(2 * a, 26, 2 * c) for _, a, c in SKIN]),
          limb([(-20, -255, 6), (-19, -205, 8), (-13, -150, 6)], [34, 32, 18], blend=16),   # 親指側の筋肉
          limb([(18, -250, -8), (17, -190, -7), (12, -140, -4)], [32, 28, 16], blend=16)]
    part('forearm', '前腕', '#f3d2bf', sculpt('skin', it, 10, 1.2, 'Bare forearm between the rolled cuff and the bracer'))

def band(name, prof, why, m=28, lift=0, tilt=0):
    """prof: (y, 腕の表面からの高さ) の列。同じ点を2回書くと角になる"""
    cs = []
    for i, (y, h) in enumerate(prof):
        a, c = arm_at(y); k = 1 if i in (0, len(prof) - 1) else 2
        r = [((a + h) * math.cos(t), y + tilt * math.cos(t), (c + h) * math.sin(t)) for t in np.linspace(0, 2 * math.pi, m + 1)]
        r[-1] = r[0]; cs += [r] * k
    return sew(name, cs, why)
def strap_prof(y0, y1, h0, h1): return [(y0, h0), (y0, h1 - .8), (y0 + .8, h1), (y1 - .8, h1), (y1, h1 - .8), (y1, h0)]
def bracer():
    b = band('base', [(-146, -3), (-146, 2.6), (-145, 3.4), (-30, 3.2), (-29, 2.4), (-29, -3)], 'Long leather bracer round the forearm')
    b += band('upper_wrap', [(-148, 1), (-148, 5.4), (-147, 6.2), (-113, 5.6), (-112, 4.8), (-112, 1)], 'Upper wrap, laid over the one below', tilt=1.5)
    b += band('middle_wrap', [(-116, 1), (-116, 4.4), (-115, 5), (-84, 4.8), (-83, 4), (-83, 1)], 'Middle wrap', tilt=-1.5)
    part('bracer', '革の腕当て', '#5d3f30', b)
    b = band('upper_strap', strap_prof(-137, -121, 3, 9), 'Strap with the upper buckle', tilt=1.5)
    b += band('lower_strap', strap_prof(-62, -45, 1, 7), 'Strap with the lower buckle')
    b += band('hem', strap_prof(-33, -27, 0, 5.4), 'Rolled hem at the wrist')
    part('straps', '腕当てのベルト', '#3f2a20', b)

def arm_band():
    cs = []
    for i, (y, h) in enumerate(strap_prof(-350, -326, -8, 5.2)):
        k = 1 if i in (0, 5) else 2
        r = [((47.5 + h) * math.cos(t), y + 2 * math.sin(t), (46.5 + h) * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 29)]
        r[-1] = r[0]; cs += [r] * k
    part('arm_band', '二の腕のベルト', '#4a3125', sew('strap', cs, 'Leather strap that holds the sleeve up'))

def buckles():
    b = ''
    for nm, y, h, wx, wy in (('upper', -129, 9, 20, 23), ('lower', -53.5, 7, 19, 24)):
        a, c = arm_at(y); z = c + h - 1.6
        b += f'''  sketch {nm}_plan on xy({n(z)}) {{
    frame_out = rect({n(wx)}, {n(wy)}, center: [0, {n(y)}], corner: 3 mm)
    frame_in = rect({n(wx - 6.4)}, {n(wy - 6.4)}, center: [0, {n(y)}], corner: 1.2 mm)
    outline = frame_out - frame_in
  }}
  // Buckle frame over the {nm} strap
  {nm}_frame = extrude({nm}_plan, 3.4 mm)
  sketch {nm}_pin_plan on xy({n(z + .6)}) {{ pin = slot(from: [{n(-wx / 2 + 1.6)}, {n(y)}], to: [{n(wx / 2 - 1.2)}, {n(y)}], width: 2.4 mm) }}
  // Prong across the {nm} buckle
  {nm}_pin = extrude({nm}_pin_plan, 3.2 mm)
'''
    for i, (t, y, h) in enumerate(((2.25, -129, 9), (2.25, -53.5, 7), (.85, -129, 9), (.85, -53.5, 7), (1.95, -98, 4.6), (1.2, -98, 4.6))):
        a, c = arm_at(y); p = np.array([(a + h) * math.cos(t), y, (c + h) * math.sin(t)])
        b += sculpt(f'stud_{i}', [ball(p, 5.2)], .1, .3, 'Round brass stud')
    part('buckles', '真ちゅうの金具', '#b8923f', b)

# ---- 手袋 ----
FING = {'index': ((-27, 93, 0), (42, 25, 21), 8.7, -.085), 'middle': ((-8, 97, 1), (46, 29, 22), 9.0, -.015),
        'ring': ((11, 93, 0), (43, 27, 21), 8.6, .06), 'pinky': ((28, 85, -2), (34, 21, 19), 7.7, .15)}
def rot(axis, a):
    x, y, z = np.array(axis, float) / np.linalg.norm(axis); c, s = math.cos(a), math.sin(a); C = 1 - c
    return np.array([[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]])
def chain(root, lens, d0, axis, ang):
    P = [np.array(root, float)]; a = 0; dirs = []
    for ln, da in zip(lens, ang):
        a += da; d = rot(axis, a) @ np.array(d0, float); dirs.append(d); P.append(P[-1] + d * ln)
    return P, dirs
def glove(fn, title, pose, thumb):
    it = []; tops = []; creases = []
    w = np.array([0, -6, 0])
    # 手のひら: 指ごとの骨に沿った平たい形
    for f, x0 in (('index', -13), ('middle', -5), ('ring', 5), ('pinky', 12)):
        root, *_ , r, _s = (*FING[f][:1], *FING[f][1:]); k = np.array(FING[f][0], float); r = FING[f][2]
        it.append(limb([(x0, -4, 0), lerp(np.array([x0, -4, 0]), k, .5) + (0, 0, 2.2), k + (0, 2, -.5)], [(27, 26, 32), (25, 26, 27), (2 * r + 2.6, 2 * r + 4, 2 * r + 3.4)], blend=9))
    it += [limb([(-14, 6, -8), (-27, 34, -11), (-33, 56, -10)], [28, 31, 22], blend=13),     # 親指の付け根
           limb([(17, 4, -7), (25, 36, -9), (28, 66, -7)], [26, 27, 21], blend=11),         # 小指側のふくらみ
           limb([(0, -34, 0), (0, -18, 0), (0, -2, 0)], [(60, 20, 45), (55, 20, 40), (56, 20, 39)], blend=12)]
    for f, (root, lens, r, sp) in FING.items():
        d0 = np.array([math.sin(sp), math.cos(sp), 0]); ax = np.array([-math.cos(sp), math.sin(sp), 0])
        P, dirs = chain(root, lens, d0, ax, pose[f])
        seg = []
        for j in range(3):
            a, c = P[j], P[j + 1]; m = lerp(a, c, .5); up = np.cross(dirs[j], ax); up = up if up[2] * 1 + 0 >= -2 else up
            r0, r1 = r * (1 - .045 * j), r * (1 - .045 * (j + 1))
            pad = -np.cross(ax, dirs[j]) * -1
            if j < 2: seg.append(limb([a, m, c], [2 * r0 * 1.03, 2 * r0 * .95, 2 * r1 * 1.05], blend=2.5))
            else: seg.append(limb([a, m, c - dirs[j] * r1 * .8], [2 * r0 * 1.03, 2 * r0 * .98, 2 * r1 * .8], blend=2.5))
        it.append(group(seg, blend=3.2))
        # 甲の向き（曲げ軸と指の向きに直交）
        for j in range(3):
            out = np.cross(ax, dirs[j]); out = out / np.linalg.norm(out)
            out0 = np.cross(ax, d0); out = out if np.dot(np.cross(ax, d0), (0, 0, 1)) > 0 else -out
            if j == 0: tops.append(raise_(ball(P[0] + out * r * .9, (15, 17, 9)), 1.3, blend=6))
            else:
                prev = dirs[j - 1]; o2 = np.cross(ax, prev); o2 = o2 if np.dot(np.cross(ax, d0), (0, 0, 1)) > 0 else -o2
                o = out + o2; o /= np.linalg.norm(o)
                for off in (-3, 0, 3):
                    q = P[j] + (dirs[j] + prev) * off * .5
                    e = o * r * .8
                    creases.append(raise_(limb([q + e - ax * r * .6, q + o * r * 1.02, q + e + ax * r * .6], [1.2, 1.7, 1.2]), -.65, blend=1.7))
    # 親指
    T = [np.array(p, float) for p in thumb]; rt = 10.2
    it.append(group([limb([T[0], lerp(T[0], T[1], .5), T[1]], [25, 22.5, 2 * rt * 1.04], blend=4),
                     limb([T[1], lerp(T[1], T[2], .5), T[2]], [2 * rt * 1.04, 2 * rt * .95, 2 * rt * .99], blend=3),
                     limb([T[2], lerp(T[2], T[3], .45), T[3]], [2 * rt * .99, 2 * rt * .96, 2 * rt * .66], blend=3)], blend=9))
    # 手首の寄りじわ
    for y, a0, a1 in ((-3, .5, 2.4), (4, .9, 2.8), (-9, 1.2, 2.9), (0, 3.5, 5.6), (-8, 3.9, 5.9)):
        tops.append(raise_(limb([(29 * math.cos(t), y + 2.5 * math.sin(3 * t), 21 * math.sin(t)) for t in np.linspace(a0, a1, 6)], [2.2]), -1.1, blend=2.6))
    b = sculpt('hand', it + tops + creases, 5, .7, 'Close-fitting leather glove')
    # 甲の3本の縫い目
    seams = []
    for f, x0 in (('index', -11), ('middle', -3), ('ring', 5)):
        k = np.array(FING[f][0], float); k2 = k + (8.5, 0, 0)
        seams.append(limb([lerp(np.array([x0 + 4, 14, 0]), k2, t) + (0, 0, 40) for t in (0, .25, .5, .72)], [.8, 1.9, 1.9, .8], toward=(0, 0, -1)))
    lines = ['group([\n      ' + ',\n      '.join(seams) + '\n    ], blend: 1.2 mm)']
    b += sculpt('stitching', lines, 1.2, .7, 'Three raised seams on the back of the hand')
    part(fn, title, '#5a3a2b', b)
lerp = lambda a, b, t: np.asarray(a, float) + (np.asarray(b, float) - np.asarray(a, float)) * t

if __name__ == '__main__':
    for f in os.listdir(R):
        if f.endswith(('.part.txt', '.asm.txt')): os.remove(f'{R}/{f}')
    sleeve(); forearm(); bracer(); arm_band(); buckles()
    if '--rest' in sys.argv:
        # 親指は骨（根元・向き・節の長さ）に沿ってまっすぐ
        d = np.array([-.62, .74, -.26]); d /= np.linalg.norm(d); t = [np.array([-22., 22, -8])]
        for ln in (38, 32, 27 - 10.2 * .62): t.append(t[-1] + d * ln)
        glove('glove_rest', '革手袋（伸ばした手）', dict.fromkeys(FING, (0, 0, 0)), t)
        a = 'partdown 3\nassembly "一人称の腕" {\n  // The wrist is the origin and the fingers point along Y\n  frame at = place(origin: [0, 0, 0], z: [0, 1, 0], x: [1, 0, 0])\n'
        for p in ('sleeve', 'cuff', 'forearm', 'bracer', 'straps', 'arm_band', 'buckles', 'glove_rest'):
            a += f'  use u_{p} = part("{p}.part")\n  joint j_{p} = fixed(at, u_{p}.o, same_way: true)\n'
        open(f'{R}/main.asm.txt', 'w').write(a + '}\n')
        sys.exit()
    glove('glove_open', '革手袋（開いた手）', dict(index=(.08, .16, .12), middle=(.12, .18, .14), ring=(.16, .2, .14), pinky=(.18, .22, .16)),
          [(-24, 26, -8), (-45, 57, -17), (-61, 84, -24), (-72, 107, -29)])
    glove('glove_grip', '革手袋（握った手）', dict(index=(1.25, 1.45, .85), middle=(1.3, 1.5, .85), ring=(1.34, 1.5, .85), pinky=(1.36, 1.45, .85)),
          [(-24, 28, -10), (-45, 55, -27), (-43, 80, -50), (-20, 84, -63)])
    a = 'partdown 3\nassembly "一人称の腕" {\n'
    for tag, x, g in (('open', -90, 'glove_open'), ('grip', 90, 'glove_grip')):
        a += f'  // The arm stands on its shoulder end, with the back of the hand to the front\n  frame at_{tag} = place(origin: [{n(x)}, 0, 560 mm], z: [0, 0, 1], x: [1, 0, 0])\n'
        for p in ('sleeve', 'cuff', 'forearm', 'bracer', 'straps', 'arm_band', 'buckles', g):
            u = p if p.startswith('glove') else f'{p}_{tag}'
            a += f'  use {u} = part("{p}.part")\n  joint j_{u} = fixed(at_{tag}, {u}.o, same_way: true)\n'
    open(f'{R}/main.asm.txt', 'w').write(a + '}\n')
