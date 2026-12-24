#!/usr/bin/env python3
"""sw.js（サービスワーカー）を作り直す。

ゲームが読み込むファイルの一覧（初回に全部キャッシュする分）と、
中身から計算した版番号を sw.js に書き込む。ファイルを足したり変えたりしたら
公開前にこれを実行する:

    python3 tools/make-sw.py

一覧に漏れがあっても、遊んでいる間に読み込んだファイルはその場でキャッシュされる。
"""
import hashlib
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 初回にキャッシュするもの（ゲームが実際に読むファイルだけ）
INCLUDE_DIRS = ['src', 'data', 'styles', 'sounds', 'icons', 'images', 'vendor']
INCLUDE_FILES = ['index.html', 'manifest.webmanifest', 'assets/heroGlbData.js', 'assets/fpArmsData.js', 'assets/fpHandClips.js', 'assets/animals/animalGlbData.js', 'assets/enemies/enemyGlbData.js', 'assets/site/natureModelData.js', 'assets/site/itemModelData.js', 'assets/site/vehicleModelData.js', 'assets/vehicles/logiVehicleData.js', 'assets/guns/gunIcons.js', 'assets/guns/arsenal/common.b64.txt']
SKIP_EXT = {'.md', '.txt', '.map'}


def collect():
    files = list(INCLUDE_FILES)
    for d in INCLUDE_DIRS:
        for base, _dirs, names in os.walk(os.path.join(ROOT, d)):
            for n in names:
                if n.startswith('.') or os.path.splitext(n)[1].lower() in SKIP_EXT:
                    continue
                files.append(os.path.relpath(os.path.join(base, n), ROOT).replace(os.sep, '/'))
    return sorted(set(files))


def main():
    files = collect()
    h = hashlib.sha256()
    for f in files:
        h.update(f.encode())
        with open(os.path.join(ROOT, f), 'rb') as fp:
            h.update(hashlib.sha256(fp.read()).digest())
    version = h.hexdigest()[:12]
    template_path = os.path.join(ROOT, 'tools', 'sw.template.js')
    with open(template_path, encoding='utf-8') as fp:
        src = fp.read()
    src = src.replace('__VERSION__', version).replace('__PRECACHE__', json.dumps(['./'] + files, ensure_ascii=False, indent=2))
    with open(os.path.join(ROOT, 'sw.js'), 'w', encoding='utf-8') as fp:
        fp.write(src)
    print(f'sw.js: version {version}, {len(files)} files')


if __name__ == '__main__':
    main()
