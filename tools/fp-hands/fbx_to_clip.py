"""RGB MoCap（ViDiHand2）で撮った一人称の手の動き（FBX）を、ゲームの指の動き（assets/fpHandClips.js）に変換する。

使い方（pip の bpy モジュール、または blender -b -P fbx_to_clip.py -- …）:
  python fbx_to_clip.py <入力.fbx> <動きの名前> <使い道> [--class <銃の種類>] [--fps 30] [--out ../../assets/fpHandClips.js]
    使い道: reload（装填）/ cycle（撃つたびの操作: ボルト・ポンプ）/ hold（構えている間）/ bowDraw（弓を引く）
    --class: 銃の種類（ar / smg / sniper / shotgun / pistol / revolver / dmr / br）。省くと全部の銃

- 骨は RGB MoCap の書き出し名（RightIndex1 … LeftThumb3、RightWrist）で探す。左右どちらかだけでもよい。
- 指の曲がりは骨の頭と尾の位置から求める（骨のロールに左右されない）。手のひら側へ曲がるのが +。
- 手首・腕の位置は使わない。手の置き場所は今までどおりゲームの装填の動き（fpGunAnim）が決め、指の形だけを撮った動きにする。
- 同じ名前の動きがあれば置き換える。
"""
import sys, json, math, re
from pathlib import Path

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
if len(argv) < 3:
    print(__doc__)
    sys.exit(1)
src, clip_id, use = argv[0], argv[1], argv[2]
opts = {argv[i]: argv[i + 1] for i in range(3, len(argv) - 1, 2)}
out = Path(opts.get('--out', Path(__file__).resolve().parents[2] / 'assets' / 'fpHandClips.js'))
fps_out = float(opts.get('--fps', 30))
gun_class = opts.get('--class')

import bpy
from mathutils import Vector

FINGERS = ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky')
# ゲームの手の型（tools/fp-hands/build_arms.py）の親指の向き（手の座標: 指の向き・親指側・甲）
REST_THUMB = Vector((0.74, 0.62, -0.26)).normalized()

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src, automatic_bone_orientation=False)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
names = {b.name: b.name for b in arm.pose.bones}


def find(side, name):
    """名前空間（mixamorig: など）や区切りの違いを吸収して骨を探す"""
    want = (side + name).lower()
    for n in names:
        if re.sub(r'^.*[:|]', '', n).replace('_', '').lower() == want:
            return arm.pose.bones[n]
    return None


scene = bpy.context.scene
start, end = scene.frame_start, scene.frame_end
# 読み込んだだけでは場面の長さが既定（1〜250）のままなので、動き（アクション）の長さを使う
action = arm.animation_data.action if arm.animation_data else None
if action:
    start, end = int(math.floor(action.frame_range[0])), int(math.ceil(action.frame_range[1]))
fps_in = scene.render.fps / scene.render.fps_base
sides = {}
for side, key in (('Right', 'R'), ('Left', 'L')):
    bones = {f'{f}{j}': find(side, f'{f}{j}') for f in FINGERS for j in (1, 2, 3)}
    wrist = find(side, 'Wrist')
    if wrist and all(bones.values()):
        sides[key] = (side, wrist, bones)
if not sides:
    print('RGB MoCap の手の骨（RightIndex1 など）が見つかりません。骨の名前:', ', '.join(list(names)[:40]))
    sys.exit(2)


def head(pb):
    return arm.matrix_world @ pb.head


def tail(pb):
    return arm.matrix_world @ pb.tail


def signed(p, c, h):
    return math.atan2(p.cross(c).dot(h), p.dot(c))


def shape_at(side, wrist, bones):
    w = head(wrist)
    palm = (head(bones['Middle1']) - w).normalized()
    across = (head(bones['Index1']) - head(bones['Pinky1']))
    across = (across - palm * across.dot(palm)).normalized()
    back = palm.cross(across).normalized()
    if side == 'Left':
        back = -back
    out = {}
    for f in FINGERS:
        angles = []
        parent_dir = palm if f != 'Thumb' else None
        for j in (1, 2, 3):
            pb = bones[f'{f}{j}']
            d = (tail(pb) - head(pb)).normalized()
            if f == 'Thumb' and j == 1:
                # 付け根: 休めた親指の向きからどれだけ手のひらへ寄ったか
                local = Vector((d.dot(palm), d.dot(across), d.dot(back)))
                angles.append(max(0.0, min(1.4, local.angle(REST_THUMB))))
                parent_dir = d
                continue
            # 曲げ軸: 4本の指は手のひらに固定した軸（指が90°以上曲がっても向きが裏返らない）。親指は直前の骨から
            h = back.cross(palm) if f != 'Thumb' else back.cross(parent_dir)
            if h.length < 1e-6:
                h = across.copy()
            h.normalize()
            angles.append(max(-0.3, min(1.9, signed(parent_dir, d, h))))
            parent_dir = d
        out[f] = [round(a, 3) for a in angles]
    out['spread'] = 0
    return out


frames = []
step = fps_in / fps_out
t = float(start)
while t <= end + 1e-6:
    scene.frame_set(int(t), subframe=t - int(t))
    frame = {}
    for key, (side, wrist, bones) in sides.items():
        frame[key] = shape_at(side, wrist, bones)
    frames.append(frame)
    t += step
clip = {'id': clip_id, 'use': use, 'fps': fps_out, 'frames': frames}
if gun_class:
    clip['gunClass'] = gun_class
clip['source'] = Path(src).name

# 書き出し先の一覧へ足す（同じ名前は置き換え）
clips = []
if out.exists():
    text = out.read_text(encoding='utf-8')
    m = re.search(r'export default (\[.*\]);', text, re.S)
    if m:
        clips = json.loads(m.group(1))
clips = [c for c in clips if c.get('id') != clip_id] + [clip]
header = ('// 一人称の指の動き（RGB MoCap で撮った手の動きを tools/fp-hands/fbx_to_clip.py で変換したもの）。\n'
          '// use: reload / cycle / hold / bowDraw。frames[i].R / .L が右手・左手の指の形（render/fpArms.js の HAND_SHAPES と同じ形）。\n')
out.write_text(header + 'export default ' + json.dumps(clips, ensure_ascii=False, separators=(',', ':')) + ';\n', encoding='utf-8')
print(f'CLIP {clip_id}: {len(frames)} frames, hands {sorted(sides)} -> {out}')
