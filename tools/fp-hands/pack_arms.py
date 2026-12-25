"""3D Builds の腕（arm_shape.py --rest を書き出した built.json）を軽くして骨の重みを付け、assets/fpArmsData.js に書き出す。

使い方: pip install numpy scipy fast-simplification trimesh embreex
        python pack_arms.py <built.json> <出力 .js>
座標: 元は手首が原点・指先が +Y・手の甲が +Z・右手の親指が -X（mm）。書き出すときに Babylon（左手系・Y上、m）へ (x, y, z) → (x, z, y) で直す。
骨の向きは Z が骨の先、Y が手の甲側、X が曲げる軸。骨の名前は RGB MoCap（ViDiHand2）の一人称の書き出しと同じ。
"""
import sys, json, math, base64
import numpy as np
import fast_simplification, trimesh
from scipy.spatial import cKDTree

SRC, OUT = sys.argv[1:3]
SHOULDER, ELBOW = -560, -270
# 指: 付け根, 3節の長さ, 半径, 横の開き（arm_shape.py の FING と同じ）
FINGERS = {
    'Index': ((-27, 93, 0), (42, 25, 21), 8.7, -.085), 'Middle': ((-8, 97, 1), (46, 29, 22), 9.0, -.015),
    'Ring': ((11, 93, 0), (43, 27, 21), 8.6, .06), 'Pinky': ((28, 85, -2), (34, 21, 19), 7.7, .15),
}
THUMB = ((-22, 22, -8), (38, 32, 27), 10.2)
TD = np.array([-.62, .74, -.26]); TD /= np.linalg.norm(TD)
# 部品: 三角形の数の目安, 角を立てるか
PARTS = {'sleeve': (3000, 0), 'cuff': (2900, 0), 'forearm': (500, 0), 'bracer': (1100, 1), 'straps': (1500, 1),
         'arm_band': (500, 1), 'buckles': (2000, 1), 'glove_rest': (8500, 0)}


def bones():
    out = [('UpperArm', None, np.array([0, SHOULDER, 0.]), np.array([0, ELBOW, 0.])),
           ('Forearm', 'UpperArm', np.array([0, ELBOW, 0.]), np.zeros(3)),
           ('Wrist', 'Forearm', np.zeros(3), np.array([0, 97., 0]))]
    for name, (root, lens, _r, sp) in FINGERS.items():
        chain(out, name, np.array(root, float), np.array([math.sin(sp), math.cos(sp), 0]), lens)
    chain(out, 'Thumb', np.array(THUMB[0], float), TD, THUMB[1])
    return out


def chain(out, name, p, d, lens):
    parent = 'Wrist'
    for i, ln in enumerate(lens):
        out.append((f'{name}{i + 1}', parent, p.copy(), p + d * ln))
        parent = f'{name}{i + 1}'
        p = p + d * ln


BONES = bones()
IX = {b[0]: i for i, b in enumerate(BONES)}
SWAP = np.eye(4)[[0, 2, 1, 3]]


def bone_frame(h, t):
    y = (t - h) / np.linalg.norm(t - h)
    x = np.cross(y, (0, 0, 1)); x /= np.linalg.norm(x)
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, y, np.cross(x, y), h / 1000
    return SWAP @ m @ SWAP


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def along(w, name, on, s, lens, half):
    """指に沿った位置 s から、3節の骨へ重みを分ける（on = この指に付く割合）"""
    k1 = ss(lens[0] - half, lens[0] + half, s)
    k2 = ss(lens[0] + lens[1] - half, lens[0] + lens[1] + half, s)
    for j, k in enumerate(((1 - k1), k1 * (1 - k2), k1 * k2)):
        w[:, IX[f'{name}{j + 1}']] += on * k


def glove_weights(P):
    w = np.zeros((len(P), len(BONES)))
    # 親指: 手のひらとの境は、付け根からの位置と親指の軸からの遠さでなめらかに
    q = P - THUMB[0]; s = q @ TD
    far = np.linalg.norm(q - np.outer(s, TD), axis=1)
    thumb = ss(-6, 20, s) * ss(21, 11.5, far)
    # 4本の指: 一番近い指に付け、水かきの所だけ隣と分け合う
    ds, ss_ = [], []
    for root, lens, r, sp in FINGERS.values():
        d = np.array([math.sin(sp), math.cos(sp), 0]); q = P - root; t = q @ d
        ds.append(np.linalg.norm(q - np.outer(np.maximum(t, 0), d), axis=1) / r); ss_.append(t)
    ds = np.array(ds); share = np.maximum(ds, .2) ** -8.
    # 指先の側では、隣の指へ重みを漏らさない
    near = ds.argmin(0); tip = ss(6, 14, np.take_along_axis(np.array(ss_), near[None], 0)[0])
    only = np.eye(4)[near].T
    share = share / share.sum(0) * (1 - tip) + only * tip
    for (name, (_, lens, r, _sp)), k, t in zip(FINGERS.items(), share, ss_):
        on = k * ss(-9, 7, t) * (1 - thumb)
        along(w, name, on, t, lens, 5.5)
    along(w, 'Thumb', thumb, s, THUMB[1], 6)
    rest = 1 - w.sum(1); hand = ss(-24, 6, P[:, 1])
    w[:, IX['Wrist']] += rest * hand
    w[:, IX['Forearm']] += rest * (1 - hand)
    return w


def weights(name, P):
    if name == 'glove_rest':
        return glove_weights(P)
    w = np.zeros((len(P), len(BONES)))
    fore = {'sleeve': ss(-312, -238, P[:, 1]), 'cuff': ss(-312, -238, P[:, 1]), 'arm_band': np.zeros(len(P))}.get(name, np.ones(len(P)))
    w[:, IX['UpperArm']] = 1 - fore; w[:, IX['Forearm']] = fore
    return w


def weld(P, f):
    _, i, inv = np.unique(np.round(P, 3), axis=0, return_index=True, return_inverse=True)
    f = inv.reshape(-1)[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    return P[i], f


def smooth_normals(P, f):
    t = P[f]; n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); N = np.zeros_like(P)
    for k in range(3):
        np.add.at(N, f[:, k], n)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)


def compact(P, f):
    u, i = np.unique(f, return_inverse=True)
    return P[u], i.reshape(-1, 3)


def split_normals(P, f, limit=math.cos(math.radians(38))):
    """角（38°より急）で法線を分ける"""
    t = P[f]; n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); area = np.linalg.norm(n, axis=1, keepdims=True); u = n / np.maximum(area, 1e-12)
    faces = [[] for _ in P]
    for i, tri in enumerate(f):
        for v in tri: faces[v].append(i)
    key, pos, nor, g = {}, [], [], np.empty_like(f)
    for i, tri in enumerate(f):
        for c, v in enumerate(tri):
            m = sum(n[j] for j in faces[v] if u[j] @ u[i] > limit); m = m / max(np.linalg.norm(m), 1e-12)
            k = (v, *np.round(m, 2))
            if k not in key: key[k] = len(pos); pos.append(P[v]); nor.append(m)
            g[i, c] = key[k]
    return np.array(pos), np.array(nor), g


def rays(k):
    i = np.arange(k) + .5; ph = np.arccos(1 - 2 * i / k); th = np.pi * (1 + 5 ** .5) * i
    return np.c_[np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)]


def main():
    d = json.load(open(SRC)); meshes = {}
    for b in d['bodies']:
        s = d['shapes'][b['shape']]
        P = np.frombuffer(base64.b64decode(s['positions']), '<f4').reshape(-1, 3).astype(float)
        f = np.frombuffer(base64.b64decode(s['indices']), '<u4').reshape(-1, 3).astype(int)
        m = np.array(b['matrix']).reshape(4, 4).T
        P = P @ m[:3, :3].T + m[:3, 3]
        if (P[f[:, 0]] * np.cross(P[f[:, 1]], P[f[:, 2]])).sum() < 0:  # 面の裏表をそろえる（外から見て左回り）
            f = f[:, ::-1]
        meshes[b['id'].split('#u_')[1]] = (*weld(P, f), b['color'])
    # ほかの部品の中に隠れて、どこからも見えない面は捨てる（曲げたときに出てくる所のために、近くだけ調べる）
    Ps, fs, n = [], [], 0
    for P, f, _ in meshes.values():
        Ps.append(P); fs.append(f + n); n += len(P)
    scene = trimesh.Trimesh(np.concatenate(Ps), np.concatenate(fs), process=False)
    D = rays(48)
    pos, nor, col, wei, idx = [], [], [], [], []
    base = 0; palette = []
    for name, (P, f, color) in meshes.items():
        target, hard = PARTS[name]
        if name == 'glove_rest':  # 腕当ての中に入った手袋の端は、薄い腕当てを突き抜けるので切る
            P, f = compact(P, f[(P[f][:, :, 1] > -33).any(1)])
        N = smooth_normals(P, f)
        o = np.repeat(P + N * .15, len(D), 0); r = np.tile(D, (len(P), 1))
        out = (r * np.repeat(N, len(D), 0)).sum(1) > .1
        hit = np.ones(len(o), bool); loc = scene.ray.intersects_any(o[out], r[out]); hit[out] = loc
        seen = ~hit.reshape(len(P), -1).all(1)
        Q, g = compact(P, f[seen[f].any(1)])
        shown = len(g)
        if shown > target:
            q, g = fast_simplification.simplify(Q.astype(np.float32), g.astype(np.int32), target_count=target, agg=5)
            Q, g = compact(q.astype(float), g.astype(int))
        if hard:
            Q, M, g = split_normals(Q, g)
        else:  # 細かいしわが残るように、法線は元の細かい形から取る
            M = smooth_normals(Q, g); dist, near = cKDTree(P).query(Q, k=6)
            k = 1 / (dist + .15) ** 2; F = (N[near] * k[..., None]).sum(1); F /= np.linalg.norm(F, axis=1, keepdims=True)
            M = np.where(((F * M).sum(1) > .5)[:, None], F, M)
        print(f'{name}: {len(f)} -> 見える面 {shown} -> {len(g)} 三角形, {len(Q)} 点')
        palette.append([round(int(color[i:i + 2], 16) / 255, 3) for i in (1, 3, 5)])
        pos.append(Q); nor.append(M); col += [len(palette) - 1] * len(Q); wei.append(weights(name, Q)); idx.append(g + base); base += len(Q)
    pos, nor, wei, idx = map(np.concatenate, (pos, nor, wei, idx))
    # y と z を入れ替えると裏返るが、Babylon（左手系）の表の面は元と同じ並びなので、並びは変えない
    # 重みは大きい4本、合計 255
    top = np.argsort(-wei, axis=1)[:, :4]; w = np.take_along_axis(wei, top, 1); w /= w.sum(1, keepdims=True)
    q = np.round(w * 255).astype(int); q[:, 0] += 255 - q.sum(1)
    top[q == 0] = 0
    frames = {n: bone_frame(h, t) for n, _, h, t in BONES}
    names = [b[0] for b in BONES]; bl = []
    for name, parent, _h, _t in BONES:
        local = frames[name] if parent is None else np.linalg.inv(frames[parent]) @ frames[name]
        bl.append({'name': name, 'parent': names.index(parent) if parent else -1, 'matrix': [round(float(x), 6) + 0. for x in local.flatten(order='F')]})
    e = lambda a, t: base64.b64encode(np.asarray(a).astype(t).tobytes()).decode()
    assert len(pos) < 65536
    data = {'bones': bl, 'vertices': len(pos), 'triangles': len(idx), 'unit': 2e-5, 'palette': palette,
            'positions': e(np.round(pos[:, [0, 2, 1]] / 1000 / 2e-5), '<i2'), 'normals': e(np.round(nor[:, [0, 2, 1]] * 127), 'i1'),
            'colors': e(col, 'u1'), 'indices': e(idx, '<u2'), 'matricesIndices': e(top, 'u1'), 'matricesWeights': e(q, 'u1')}
    print('合計', len(idx), '三角形', len(pos), '点')
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('// 一人称の腕と手袋の手（右手）。3D Builds の形（tools/fp-hands/arm_shape.py）から tools/fp-hands/pack_arms.py が生成。\n')
        f.write('// 頂点は base64（読み方は src/render/fpArms.js の readArm）。骨の名前は RGB MoCap（ViDiHand2）と同じ。左手はゲーム側で鏡に映す。\n')
        f.write('export default ' + json.dumps(data, separators=(',', ':')) + ';\n')


main()
