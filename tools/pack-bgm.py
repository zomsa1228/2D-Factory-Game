#!/usr/bin/env python3
"""BGM（zukisuzuki と、Suno で作った Grassland 2）の曲をゲーム用のファイルにする。

曲は規約で「音源データそのままの二次配布」が禁止されているので、
ゲームの中で鳴らすためだけの形（96kbps に変換して、ゲームだけが戻せるように並びを崩したもの）にして
music/zs/<id>.b64.txt に置く（公開先の都合で base64 の文字にする）。単体の MP3 としては置かない。戻し方は src/systems/bgm.js の unpackBgm。

    python3 tools/pack-bgm.py <元の MP3 があるフォルダ>

元のファイル名は曲ページの名前（overflow.mp3, sweet-dreams.mp3 など）。フォルダに無い曲は飛ばす。ffmpeg が必要。
"""
import base64
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAGIC = b'LGB1'
KEY = b'Logistories-BGM/zukisuzuki-in-game-only'
TRACKS = ['grassland-2', 'overflow', 'reaction', 'investment', 'sweet-dreams', 'call-me-again', 'take-care',
          'access', 'destiny', 'waffle', 'my-hometown', 'make-it', 'workshop']


def scramble(data):
    out = bytearray(data)
    n = len(KEY)
    for i in range(len(out)):
        out[i] ^= KEY[i % n] ^ (i * 131 & 0xFF)
    return MAGIC + bytes(out)


def main():
    src = sys.argv[1]
    dst = os.path.join(ROOT, 'music', 'zs')
    os.makedirs(dst, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name in TRACKS:
            if not os.path.exists(os.path.join(src, name + '.mp3')):
                continue
            mp3 = os.path.join(tmp, name + '.mp3')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', os.path.join(src, name + '.mp3'), '-vn', '-map_metadata', '-1',
                            '-ac', '2', '-ar', '44100', '-b:a', '96k', mp3], check=True)
            with open(mp3, 'rb') as fp:
                data = scramble(fp.read())
            with open(os.path.join(dst, name.replace('-', '_') + '.b64.txt'), 'wb') as fp:
                fp.write(base64.b64encode(data))
            print(name, len(data))


if __name__ == '__main__':
    main()
