// cfg/*.json が使う素材（GLB）を Free Game 3D Assets の API から downloads/ に取ってくる
// 使い方: node fetch.mjs   （ファイルの URL は自分で組み立てず、API の download_url を使う決まり）
import fs from 'fs';
import path from 'path';
const here = path.dirname(new URL(import.meta.url).pathname);
const slugs = new Set();
for (const f of fs.readdirSync(path.join(here, 'cfg'))) {
  for (const m of JSON.parse(fs.readFileSync(path.join(here, 'cfg', f), 'utf8')).models) slugs.add(path.basename(m.file, '.glb'));
}
fs.mkdirSync(path.join(here, 'downloads'), { recursive: true });
for (const slug of slugs) {
  const out = path.join(here, 'downloads', `${slug}.glb`);
  if (fs.existsSync(out)) continue;
  const detail = await (await fetch(`https://3d-api.freegameui.net/v1/assets/model/${slug}`)).json();
  const glb = detail.files.find((f) => f.role === 'glb');
  console.log('download', slug, (glb.size / 1e6).toFixed(1), 'MB');
  fs.writeFileSync(out, Buffer.from(await (await fetch(glb.download_url)).arrayBuffer()));
}
