"""一人称の手袋を指なしにする（設定画・三人称の主人公と同じ）。pack_arms.py で作った assets/fpArmsData.js にあとから掛ける。

指の付け根の節の途中で面を切り分け、その先を肌の色にする。2回掛けても変わらない。
使い方: python3 tools/fp-hands/fingerless.py
"""
import base64
import json
from pathlib import Path

import numpy as np

FILE = Path(__file__).resolve().parents[2] / 'assets/fpArmsData.js'
# 手袋の端の位置（m、骨の付け根から）
CUTS = {'Index1': .024, 'Middle1': .026, 'Ring1': .024, 'Pinky1': .019, 'Thumb2': .012}
SKIN_THIN = .94  # 肌の側は手袋の厚みの分だけ細くして、端に段を付ける


def main():
    text = FILE.read_text(encoding='utf-8')
    start = text.index('{')
    d = json.loads(text[start:text.rindex('}') + 1])
    if d.get('fingerless'):
        return print('もう指なし')
    read = lambda k, t, n: np.frombuffer(base64.b64decode(d[k]), t).reshape(-1, n)
    P = read('positions', '<i2', 3) * d['unit']
    N = read('normals', 'i1', 3) / 127
    C = read('colors', 'u1', 1)[:, 0]
    F = read('indices', '<u2', 3)
    MI, MW = read('matricesIndices', 'u1', 4), read('matricesWeights', 'u1', 4) / 255
    names = [b['name'] for b in d['bones']]
    W = np.zeros((len(P), len(names)))
    np.add.at(W, (np.arange(len(P))[:, None], MI), MW)

    # 骨の休みの姿勢（手首が原点）
    world = []
    for b in d['bones']:
        m = np.array(b['matrix']).reshape(4, 4)
        world.append(m if b['parent'] < 0 else m @ world[b['parent']])

    glove = max(range(len(d['palette'])), key=lambda c: (C == c).sum())
    fingers = {n: [i for i, x in enumerate(names) if x.startswith(n[:-1])] for n in CUTS}
    share = np.stack([W[:, ids].sum(1) for ids in fingers.values()], 1)
    owner = np.where(share.max(1) > .3, share.argmax(1), -1)
    dist = np.full((len(P), len(CUTS)), -1.)
    local = []
    for k, (n, cut) in enumerate(CUTS.items()):
        inv = np.linalg.inv(world[names.index(n)])
        q = np.c_[P, np.ones(len(P))] @ inv
        local.append((q[:, :3], world[names.index(n)]))
        dist[:, k] = q[:, 2] - cut

    skin = len(d['palette'])
    d['palette'].append(d['palette'][2])
    out = {'P': [], 'N': [], 'C': [], 'W': []}
    seen = {}

    def add(parts, finger, is_skin):
        """parts = [(頂点, 割合), ...]"""
        key = (tuple(sorted(parts)), finger if is_skin else -1)
        if key in seen:
            return seen[key]
        ids = [p[0] for p in parts]; r = np.array([p[1] for p in parts])[:, None]
        p = (P[ids] * r).sum(0)
        if is_skin:
            q = (local[finger][0][ids] * r).sum(0) * [SKIN_THIN, SKIN_THIN, 1]
            p = (np.r_[q, 1] @ local[finger][1])[:3]
        n = (N[ids] * r).sum(0)
        out['P'].append(p); out['N'].append(n / max(np.linalg.norm(n), 1e-6))
        out['C'].append(skin if is_skin else C[ids[0]]); out['W'].append((W[ids] * r).sum(0))
        seen[key] = len(out['P']) - 1
        return seen[key]

    faces = []
    for tri in F:
        own = owner[tri]
        k = own.max()
        s = dist[tri, k] if k >= 0 else None
        if k < 0 or C[tri[0]] != glove or (s <= 0).all() or not np.isin(own, (k, -1)).all():
            faces.append([add([(int(v), 1.)], -1, False) for v in tri]); continue
        for is_skin in (False, True):
            poly = []
            for a in range(3):
                b = (a + 1) % 3
                if (s[a] > 0) == is_skin:
                    poly.append(add([(int(tri[a]), 1.)], k, is_skin))
                if (s[a] > 0) != (s[b] > 0):
                    lo, hi = (a, b) if tri[a] < tri[b] else (b, a)
                    t = round(float(s[lo] / (s[lo] - s[hi])), 5)
                    poly.append(add([(int(tri[lo]), 1 - t), (int(tri[hi]), t)], k, is_skin))
            faces += [[poly[0], poly[i], poly[i + 1]] for i in range(1, len(poly) - 1)]
    P, N, C, W = (np.array(out[k]) for k in 'PNCW')
    assert len(P) < 65536
    top = np.argsort(-W, axis=1)[:, :4]
    w = np.take_along_axis(W, top, 1); w /= w.sum(1, keepdims=True)
    w = np.round(w * 255).astype(int); w[:, 0] += 255 - w.sum(1); top[w == 0] = 0
    enc = lambda a, t: base64.b64encode(np.asarray(a).astype(t).tobytes()).decode()
    d.update(vertices=len(P), triangles=len(faces), positions=enc(np.round(P / d['unit']), '<i2'), normals=enc(np.round(N * 127), 'i1'),
             colors=enc(C, 'u1'), indices=enc(faces, '<u2'), matricesIndices=enc(top, 'u1'), matricesWeights=enc(w, 'u1'), fingerless=True)
    FILE.write_text(text[:start] + json.dumps(d, separators=(',', ':')) + ';\n', encoding='utf-8')
    print(len(faces), '三角形', len(P), '点', (C == skin).sum(), '点が肌')


main()
