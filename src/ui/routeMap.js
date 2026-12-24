/**
 * routeMap.js
 * 鉄道の路線図と、路線の項目リスト（仕様 #669）。トラックの路線も同じリストで組む（路線図は鉄道だけ）。
 *
 * - 線路ブロック（線路のマス）と路線の項目を元に描く。駅から次の駅までは最短経路（rail.findRoute）。
 * - 全路線を出し、開いた駅を通る路線は濃く、ほかは薄く描く。路線を直すと、その場で描き直す。
 * - 同じ線路を通る路線は、路線ごとに決めたレーンに並べて描く（重ねない）。駅の札は通る路線のレーンをまたぐ板で、
 *   止まる路線のレーンにだけ丸を打つ。
 * - 左の一覧で路線を選ぶと、その路線の項目（駅・スイッチバック）のリストになる。::: のつまみで並び替える。
 */
import { el } from './dom.js';
import { icon } from './icons.js';
import { LINE_KINDS, STOP_ACTIONS, STOP_UNTIL } from '../systems/lines.js';
import { canRunBothWays } from '../systems/rail.js';
import { textFactor } from './viewScale.js';

const LANE = 6; // レーンの間隔（px）
const RAIL_COLOR = '#575c62';
const INK = '#e3e6e8';
const FAINT = '#8c9297';
const PLATE = '#1f272e';

const edgeKey = (a, b) => (a.x < b.x || (a.x === b.x && a.z < b.z) ? `${a.x},${a.z},${b.x},${b.z}` : `${b.x},${b.z},${a.x},${a.z}`);
const isFlat = (a, b) => a.z === b.z; // 東西の辺

export class RouteMap {
  /** @param {import('./panels.js').Panels} panels */
  constructor(panels) {
    this.panels = panels;
    this.game = panels.game;
    /** 項目リストを開いている路線（種類ごと）。null なら一覧 */
    this.selected = { train: null, truck: null };
    this.armedDelete = null;
    this.tools = null; // つまみを押して「上へ・下へ」を出している項目の位置
    this.drag = null;
    this.view = { zoom: 1, x: 0, z: 0 };
    this.canvas = null;
  }

  get dragging() {
    return Boolean(this.drag);
  }

  line(kind) {
    const line = this.game.lines.get(this.selected[kind]);
    if (!line || line.kind !== kind) this.selected[kind] = null;
    return this.selected[kind] ? line : null;
  }

  select(kind, lineId) {
    this.selected[kind] = lineId;
    this.armedDelete = null;
    this.tools = null;
  }

  rerender() {
    this.panels.render();
  }

  /** パネルの中身。building は開いている駅（列車の画面などから開いたときは null） */
  render(building, kind = 'train') {
    this.station = building;
    const side = this.renderSide(building, kind);
    if (kind !== 'train') return [el('div', { class: 'route-map route-map--list' }, [side])];
    if (!this.canvas) {
      this.canvas = el('canvas', { class: 'route-map__canvas', role: 'img', 'aria-label': '鉄道の路線図' });
      this.bindCanvas(this.canvas);
    }
    const zoom = (factor) => () => { this.zoomBy(factor); };
    const map = el('div', { class: 'route-map__map' }, [
      this.canvas,
      el('span', { class: 'route-map__north', text: '北' }),
      el('div', { class: 'route-map__tools' }, [
        el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '路線図を大きく', onclick: zoom(1.5) }, [icon('plus')]),
        el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '路線図を小さく', onclick: zoom(1 / 1.5) }, [icon('minus')]),
        el('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '路線図の全体を出す', onclick: () => { this.view = { zoom: 1, x: 0, z: 0 }; this.draw(); } }, [icon('locate')]),
      ]),
    ]);
    requestAnimationFrame(() => this.draw());
    return [el('div', { class: 'route-map' }, [side, map])];
  }

  /* ================= 左: 路線一覧・項目リスト ================= */
  renderSide(building, kind) {
    const line = this.line(kind);
    return el('section', { class: 'route-map__side' }, line ? this.renderLine(line, building) : this.renderList(building, kind));
  }

  renderList(building, kind) {
    const { lines } = this.game;
    const info = LINE_KINDS[kind];
    const all = lines.ofKind(kind);
    const add = el('button', { class: 'btn btn--icon btn--primary', type: 'button', 'aria-label': '新しい路線', title: '新しい路線', onclick: () => {
      const made = lines.create(kind, building?.id ?? null);
      this.select(kind, made.id);
      this.rerender();
    } }, [icon('plus')]);
    return [
      el('div', { class: 'route-map__head' }, [el('h3', { class: 'panel__section', text: '路線一覧' }), add]),
      all.length
        ? el('ul', { class: 'route-map__lines' }, all.map((line) => {
          const here = building && lines.hasStop(line, building.id);
          const stops = lines.liveStops(line).length;
          return el('li', {}, [el('button', { class: `route-line${here ? ' is-here' : ''}`, type: 'button', style: `--line-color: ${line.color}`, onclick: () => { this.select(kind, line.id); this.rerender(); } }, [
            el('span', { class: 'route-line__mark', 'aria-hidden': 'true' }),
            el('span', { class: 'route-line__name', text: line.name }),
            el('span', { class: 'route-line__note', text: `${info.stopName}${stops}・${kind === 'truck' ? '車両' : '列車'}${lines.runners(line).length}${here ? `・この${info.stopName}を通る` : ''}` }),
            icon('chevron-right'),
          ])]);
        }))
        : el('p', { class: 'panel__empty', text: `まだ路線がありません。右上の＋で${building ? `「${building.stationName}」から始まる` : ''}路線を作れます。` }),
    ];
  }

  renderLine(line, building) {
    const { lines, data, factory } = this.game;
    const kind = line.kind;
    const info = LINE_KINDS[kind];
    const train = kind === 'train';
    const back = el('button', { class: 'btn btn--sm', type: 'button', onclick: () => { this.select(kind, null); this.rerender(); } }, [icon('arrow-left', { size: 15 }), '路線一覧']);
    const name = el('input', { class: 'input', type: 'text', value: line.name, maxlength: 20, 'aria-label': '路線名', onchange: () => {
      line.name = name.value.trim() || line.name;
      lines.changed();
      this.rerender();
    } });
    const content = [
      el('div', { class: 'route-map__head' }, [back]),
      el('div', { class: 'route-map__name', style: `--line-color: ${line.color}` }, [el('span', { class: 'route-line__mark', 'aria-hidden': 'true' }), name]),
    ];

    const legs = train ? this.model().legsOf.get(line.id) ?? [] : [];
    const plan = lines.plan(line);
    const rows = line.items.map((item, index) => this.renderItem(line, item, index, building, plan, legs));
    this.listEl = el('ol', { class: 'route-items' }, rows);
    content.push(rows.length
      ? this.listEl
      : el('p', { class: 'panel__empty', text: `まだ項目がありません。下で${info.stopName}を足してください。` }));
    if (rows.length > 1) content.push(el('p', { class: 'panel__subtitle', text: '上から順に回り、最後まで行ったら1番に戻ります。左端のつまみで並び替えられます。' }));

    const candidates = [...factory.buildings.values()].filter((entry) => {
      const def = data.buildings.get(entry.typeId);
      // トラックの路線には、トラックの停車場所のあるコンテナの施設も入れられる
      return def?.kind === info.stopKind || (!train && def?.truckBay);
    });
    const add = el('select', { class: 'select', 'aria-label': `足す${info.stopName}` }, candidates.map((entry) => el('option', { value: entry.id, text: entry.stationName, selected: entry.id === (this.addId ?? building?.id) })));
    add.addEventListener('change', () => { this.addId = add.value; });
    content.push(el('div', { class: 'panel__actions' }, [
      candidates.length ? add : null,
      el('button', { class: 'btn', type: 'button', disabled: !candidates.length, onclick: () => { lines.addStop(line, add.value); this.rerender(); } }, [icon('plus', { size: 15 }), `${info.stopName}を足す`]),
      train ? el('button', { class: 'btn', type: 'button', onclick: () => { lines.addSwitchback(line); this.rerender(); } }, [icon('undo-2', { size: 15 }), 'スイッチバックを足す']) : null,
    ]));

    const runners = lines.runners(line);
    const word = train ? '列車' : 'トラック';
    content.push(el('p', { class: 'panel__subtitle', text: runners.length ? `走っている${word}: ${runners.map((runner) => runner.name).join('、')}` : `この路線を走る${word}はまだありません。${word}の画面で、この路線を選んでください。` }));
    if (train && plan.some((stop) => stop.switchback)) {
      const oneWay = runners.filter((runner) => !canRunBothWays(runner));
      content.push(el('p', { class: `panel__subtitle${oneWay.length ? ' is-warn' : ''}`, text: oneWay.length
        ? `${oneWay.map((runner) => runner.name).join('、')}は動力車が片側だけなので、スイッチバックできません。最後尾にも蒸気機関車・ディーゼル軌道車・電気軌道車のどれかをつないでください。`
        : 'スイッチバックする列車には、両端に動力車（蒸気機関車・ディーゼル軌道車・電気軌道車）が要ります。' }));
    }
    const armed = this.armedDelete === line.id;
    content.push(el('div', { class: 'panel__actions' }, [el('button', { class: 'btn btn--danger', type: 'button', onclick: () => {
      if (!armed) {
        this.armedDelete = line.id;
        this.rerender();
        return;
      }
      lines.remove(line.id);
      this.select(kind, null);
      this.game.hud.toast(`${line.name}を消しました（走っていた${word}は路線なしになります）`, 'good');
      this.rerender();
    } }, [icon('trash-2', { size: 15 }), armed ? 'もう一度押すと消す' : '路線を消す'])]));
    return content;
  }

  /** 項目1つ（駅・スイッチバック）。どちらも同じ形の行で、同じように並び替えられる */
  renderItem(line, item, index, building, plan, legs) {
    const { lines, factory } = this.game;
    const move = (to) => {
      lines.moveItem(line, index, to);
      if (this.tools !== null) this.tools = Math.max(0, Math.min(line.items.length - 1, to));
      this.rerender();
      this.panels.panel.querySelectorAll('.route-item__grip')[Math.max(0, Math.min(line.items.length - 1, to))]?.focus({ preventScroll: true });
    };
    const switchback = item.type === 'switchback';
    const label = switchback ? 'スイッチバック' : lines.stopName(item.stop);
    const grip = el('button', { class: 'route-item__grip', type: 'button', 'aria-label': `${label}を並び替える`, 'aria-expanded': this.tools === index ? 'true' : 'false' }, [icon('grip-vertical')]);
    grip.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      event.stopPropagation();
      move(index + (event.key === 'ArrowUp' ? -1 : 1));
    });
    grip.addEventListener('pointerdown', (event) => this.startDrag(event, line, index));
    grip.addEventListener('click', () => {
      if (this.suppressClick) return;
      this.tools = this.tools === index ? null : index;
      this.rerender();
    });

    const stop = plan.find((entry) => entry.index === index);
    const notes = [];
    if (switchback) {
      const above = line.items.slice(0, index).reverse().find((entry) => entry.type === 'stop') ?? line.items.find((entry) => entry.type === 'stop');
      notes.push(above ? `「${lines.stopName(above.stop)}」で折り返す` : '折り返す駅がまだありません');
    } else if (line.kind === 'train' && stop) {
      const leg = legs.find((entry) => entry.index === index);
      if (leg && !leg.cells) notes.push('次の駅まで線路がつながっていません');
    }
    const select = (text, value, options, onchange) => {
      const element = el('select', { class: 'select', 'aria-label': `${label}の${text}` }, options.map(([id, name]) => el('option', { value: id, text: name, selected: id === value })));
      element.addEventListener('change', () => { onchange(element.value); lines.changed(line); this.rerender(); });
      return element;
    };
    const seconds = this.game.data.config.rail.wide?.dwellSeconds ?? this.game.data.config.rail.dwellSeconds;
    const gone = !switchback && !factory.buildings.has(item.stop);
    return el('li', { class: `route-item${switchback ? ' is-switchback' : ''}${item.stop && item.stop === building?.id ? ' is-here' : ''}${gone ? ' is-gone' : ''}`, style: `--line-color: ${line.color}` }, [
      grip,
      el('span', { class: 'route-item__num num', text: `${index + 1}` }),
      el('div', { class: 'route-item__body' }, [
        el('span', { class: 'route-item__name' }, [switchback ? icon('undo-2', { size: 15 }) : null, label]),
        notes.length ? el('span', { class: `route-item__note${switchback ? '' : ' is-warn'}`, text: notes.join('。') }) : null,
        !switchback && line.kind === 'train' ? el('div', { class: 'route-item__settings' }, [
          select('動作', item.action, Object.entries(STOP_ACTIONS), (value) => { item.action = value; }),
          select('停車条件', item.until, Object.entries(STOP_UNTIL).map(([id, name]) => [id, id === 'time' ? `${seconds}${name}` : name]), (value) => { item.until = value; }),
        ]) : null,
        this.tools === index ? el('div', { class: 'panel__actions' }, [
          el('button', { class: 'btn btn--sm', type: 'button', disabled: index === 0, onclick: () => move(index - 1) }, [icon('arrow-up', { size: 15 }), '上へ']),
          el('button', { class: 'btn btn--sm', type: 'button', disabled: index === line.items.length - 1, onclick: () => move(index + 1) }, [icon('arrow-down', { size: 15 }), '下へ']),
        ]) : null,
      ]),
      el('button', { class: 'btn btn--icon route-item__remove', type: 'button', 'aria-label': `${label}を外す`, onclick: () => { this.tools = null; lines.removeItem(line, index); this.rerender(); } }, [icon('trash-2', { size: 16 })]),
    ]);
  }

  /** つまみのドラッグ: 行を指に合わせて動かし、離した位置に入れる */
  startDrag(event, line, index) {
    if (event.button > 0) return;
    this.suppressClick = false;
    const rows = [...this.listEl.children];
    const row = rows[index];
    const boxes = rows.map((entry) => entry.getBoundingClientRect());
    const scale = boxes[index].height / Math.max(1, row.offsetHeight); // 画面の箱ごと縮めているとき（スマホ）
    const startY = event.clientY;
    let to = index;
    const onMove = (e) => {
      const dy = e.clientY - startY;
      if (!this.drag) {
        if (Math.abs(dy) < 5) return;
        this.drag = { line, index };
        this.suppressClick = true;
        row.classList.add('is-dragging');
      }
      e.preventDefault();
      const middle = boxes[index].top + boxes[index].height / 2 + dy;
      to = boxes.filter((box, i) => i !== index && box.top + box.height / 2 < middle).length;
      const shift = boxes[index].height + (boxes[1] ? Math.max(0, boxes[1].top - boxes[0].bottom) : 0);
      rows.forEach((entry, i) => {
        const y = i === index ? dy : i > index && i <= to ? -shift : i < index && i >= to ? shift : 0;
        entry.style.transform = y ? `translateY(${y / scale}px)` : '';
      });
    };
    const finish = (commit) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      const moved = this.drag;
      this.drag = null;
      if (!moved) return;
      if (commit) this.game.lines.moveItem(line, index, to);
      this.tools = null;
      if (this.panels.isOpen) this.rerender();
      setTimeout(() => { this.suppressClick = false; }, 0);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  /* ================= 路線図の中身（線路と路線から作る） ================= */
  /** 線路・駅・路線が変わったときだけ作り直す */
  model() {
    const { rail, lines, factory } = this.game;
    const signature = `${lines.version}|${factory.railAt.size}|${factory.railAt2.size}|${factory.buildings.size}|${factory.layoutVersion ?? 0}`;
    if (this.cache?.signature === signature) return this.cache;
    const previous = rail.s;
    const stations = new Map();
    const legsOf = new Map(); // 路線ID → [{ from, to, index, gauge, cells }]
    const railCells = [];
    try {
      for (const gauge of [1, 2]) {
        rail.s = gauge;
        const toWorld = (cell) => ({ x: (cell.x + 0.5) * gauge, z: (cell.z + 0.5) * gauge });
        for (const cellKey of rail.railMap.keys()) {
          const [x, z] = cellKey.split(',').map(Number);
          for (const next of rail.railNeighbors(x, z)) if (next.x > x || next.z > z) railCells.push([toWorld({ x, z }), toWorld(next)]);
        }
        for (const station of rail.stations()) {
          const cells = rail.stopCells(station);
          const middle = cells[Math.floor(cells.length / 2)] ?? null;
          stations.set(station.id, { id: station.id, name: station.stationName, gauge, cell: middle, ...(middle ? toWorld(middle) : { x: station.x, z: station.z }) });
        }
      }
      for (const line of lines.ofKind('train')) {
        const plan = lines.plan(line);
        const legs = [];
        plan.forEach((stop, i) => {
          const from = stations.get(stop.id);
          const to = stations.get(plan[(i + 1) % plan.length].id);
          if (!from || !to || from === to) return;
          rail.s = from.gauge;
          const route = from.cell && to.cell && from.gauge === to.gauge ? rail.findRoute(from.cell, [to.cell]) : null;
          legs.push({ from, to, index: stop.index, gauge: from.gauge, cells: route ? [from.cell, ...route] : null });
        });
        legsOf.set(line.id, legs);
      }
    } finally {
      rail.s = previous;
    }
    this.cache = { signature, stations, legsOf, railCells, ...this.layLanes(legsOf) };
    return this.cache;
  }

  /**
   * レーン決め。線路を共有する路線どうしには違う番号を付け、路線の全長で同じ番号のまま並べる（途中で入れ替わらない）。
   * 向きの符号（signOf）は、曲がり角で内側・外側がそろうように、つながった辺をたどって決める。
   */
  layLanes(legsOf) {
    const users = new Map(); // 辺 → 通る路線
    const links = new Map(); // 辺 → [隣の辺, 符号が同じか]
    const link = (a, b, same) => {
      if (!links.has(a)) links.set(a, []);
      links.get(a).push([b, same]);
    };
    for (const [lineId, legs] of legsOf) {
      for (const { gauge, cells } of legs) {
        for (let i = 1; i < (cells?.length ?? 0); i += 1) {
          const [a, b, c] = [cells[i - 1], cells[i], cells[i + 1]];
          const edge = `${gauge}:${edgeKey(a, b)}`;
          if (!users.has(edge)) users.set(edge, new Set());
          users.get(edge).add(lineId);
          if (!c) continue;
          const next = `${gauge}:${edgeKey(b, c)}`;
          const [flat, nextFlat] = [isFlat(a, b), isFlat(b, c)];
          let same = true;
          if (flat !== nextFlat) {
            const sideX = flat ? a.x - b.x : c.x - b.x;
            const sideZ = flat ? c.z - b.z : a.z - b.z;
            same = sideX === sideZ;
          }
          link(edge, next, same);
          link(next, edge, same);
        }
      }
    }
    const signOf = new Map();
    for (const start of users.keys()) {
      if (signOf.has(start)) continue;
      signOf.set(start, 1);
      const queue = [start];
      while (queue.length) {
        const edge = queue.pop();
        for (const [next, same] of links.get(edge) ?? []) {
          if (signOf.has(next)) continue;
          signOf.set(next, signOf.get(edge) * (same ? 1 : -1));
          queue.push(next);
        }
      }
    }
    // 線路を共有する路線のまとまりごとに、空いている一番小さいレーン番号を付ける
    const shares = new Map([...legsOf.keys()].map((id) => [id, new Set()]));
    for (const ids of users.values()) for (const a of ids) for (const b of ids) if (a !== b) shares.get(a).add(b);
    const laneOf = new Map();
    const done = new Set();
    for (const first of shares.keys()) {
      if (done.has(first)) continue;
      const group = [];
      const queue = [first];
      done.add(first);
      while (queue.length) {
        const id = queue.shift();
        const taken = new Set([...shares.get(id)].map((other) => laneOf.get(other)));
        let lane = 0;
        while (taken.has(lane)) lane += 1;
        laneOf.set(id, lane);
        group.push(id);
        for (const other of shares.get(id)) {
          if (done.has(other)) continue;
          done.add(other);
          queue.push(other);
        }
      }
      const count = Math.max(...group.map((id) => laneOf.get(id))) + 1;
      for (const id of group) laneOf.set(id, laneOf.get(id) - (count - 1) / 2); // 真ん中の線路をはさんで左右に振り分ける
    }
    return { users, signOf, laneOf };
  }

  /* ================= 描画 ================= */
  /** いま映している範囲（px / マス と中心） */
  fit(model, width, height) {
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = ({ x, z }) => { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); };
    for (const station of model.stations.values()) grow(station);
    for (const legs of model.legsOf.values()) for (const leg of legs) for (const cell of leg.cells ?? []) grow({ x: (cell.x + 0.5) * leg.gauge, z: (cell.z + 0.5) * leg.gauge });
    if (!Number.isFinite(x0)) for (const [a, b] of model.railCells) { grow(a); grow(b); }
    if (!Number.isFinite(x0)) grow(this.game.player.position);
    const margin = Math.min(56, width * 0.14);
    const base = Math.min((width - margin * 2) / Math.max(8, x1 - x0), (height - margin * 2) / Math.max(8, z1 - z0), 24);
    const scale = base * this.view.zoom;
    const cx = (x0 + x1) / 2 + this.view.x;
    const cz = (z0 + z1) / 2 + this.view.z;
    return { scale, px: (x) => width / 2 + (x - cx) * scale, py: (z) => height / 2 - (z - cz) * scale };
  }

  /** 1区間の折れ線（レーンのずれを付けた画面の点） */
  legPoints(leg, lineId, model, fit) {
    const offset = (model.laneOf.get(lineId) ?? 0) * LANE;
    const at = (cell, dx, dy) => ({ x: fit.px((cell.x + 0.5) * leg.gauge) + dx, y: fit.py((cell.z + 0.5) * leg.gauge) - dy });
    const { cells } = leg;
    const edges = cells.slice(1).map((cell, i) => ({ flat: isFlat(cells[i], cell), offset: offset * (model.signOf.get(`${leg.gauge}:${edgeKey(cells[i], cell)}`) ?? 1) }));
    const beside = (cell, edge) => (edge.flat ? at(cell, 0, edge.offset) : at(cell, edge.offset, 0));
    const points = [beside(cells[0], edges[0])];
    for (let i = 1; i < edges.length; i += 1) {
      const [a, b] = [edges[i - 1], edges[i]];
      if (a.flat === b.flat) {
        if (a.offset !== b.offset) points.push(beside(cells[i], a), beside(cells[i], b));
      } else points.push(a.flat ? at(cells[i], b.offset, a.offset) : at(cells[i], a.offset, b.offset));
    }
    points.push(beside(cells[cells.length - 1], edges[edges.length - 1]));
    return points;
  }

  draw() {
    const { canvas } = this;
    if (!canvas?.isConnected) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const model = this.model();
    const fit = this.fit(model, width, height);
    const { lines, rail } = this.game;
    const all = lines.ofKind('train');
    const chosen = this.line('train');
    // 濃く描く路線: 開いた駅を通る路線（路線を選んでいるときはその路線も）。駅を開いていないときは選んだ路線か全部
    const strong = new Set(all.filter((line) => line === chosen || (this.station ? lines.hasStop(line, this.station.id) : !chosen)).map((line) => line.id));

    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = RAIL_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [a, b] of model.railCells) {
      ctx.moveTo(fit.px(a.x), fit.py(a.z));
      ctx.lineTo(fit.px(b.x), fit.py(b.z));
    }
    ctx.stroke();

    this.hits = [];
    for (const line of [...all].sort((a, b) => strong.has(a.id) - strong.has(b.id) || (a === chosen) - (b === chosen))) {
      ctx.globalAlpha = strong.has(line.id) ? 1 : 0.35;
      ctx.strokeStyle = line.color;
      ctx.lineWidth = line === chosen ? LANE - 0.5 : LANE - 2;
      for (const leg of model.legsOf.get(line.id) ?? []) {
        const points = leg.cells ? this.legPoints(leg, line.id, model, fit) : [leg.from, leg.to].map((p) => ({ x: fit.px(p.x), y: fit.py(p.z) }));
        ctx.setLineDash(leg.cells ? [] : [3, 6]); // 線路がつながっていない区間は点線
        ctx.beginPath();
        points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
        this.hits.push({ line, points });
      }
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    this.drawStations(ctx, model, fit, all, strong);
    this.drawTrains(ctx, fit, rail);
  }

  /** 駅: 通る路線のレーンをまたぐ板。止まる路線のレーンに丸を打つ */
  drawStations(ctx, model, fit, all, strong) {
    const family = getComputedStyle(this.canvas).fontFamily;
    const labels = [];
    for (const station of model.stations.values()) {
      const lanes = []; // { line, offset, flat, stops }
      for (const line of all) {
        const legs = model.legsOf.get(line.id) ?? [];
        const stops = this.game.lines.hasStop(line, station.id);
        for (const leg of legs) {
          if (!leg.cells || !station.cell || leg.gauge !== station.gauge) continue;
          const i = leg.cells.findIndex((cell) => cell.x === station.cell.x && cell.z === station.cell.z);
          if (i < 0) continue;
          const [a, b] = i ? [leg.cells[i - 1], leg.cells[i]] : [leg.cells[0], leg.cells[1]];
          const sign = model.signOf.get(`${leg.gauge}:${edgeKey(a, b)}`) ?? 1;
          lanes.push({ line, stops, flat: isFlat(a, b), offset: (model.laneOf.get(line.id) ?? 0) * LANE * sign });
          break;
        }
        if (stops && !lanes.some((lane) => lane.line === line)) lanes.push({ line, stops, flat: true, offset: 0 });
      }
      const x = fit.px(station.x);
      const y = fit.py(station.z);
      const flat = lanes[0]?.flat ?? true;
      const offsets = lanes.map((lane) => lane.offset);
      const low = Math.min(0, ...offsets) - 6;
      const high = Math.max(0, ...offsets) + 6;
      const box = flat ? [x - 6, y - high, 12, high - low] : [x + low, y - 6, high - low, 12];
      const here = station.id === this.station?.id;
      const lit = here || lanes.some((lane) => strong.has(lane.line.id));
      ctx.fillStyle = PLATE;
      ctx.strokeStyle = here ? '#7fd6ff' : lit ? INK : FAINT;
      ctx.lineWidth = here ? 3 : 2;
      ctx.fillRect(...box);
      ctx.strokeRect(...box);
      for (const lane of lanes) {
        if (!lane.stops) continue;
        ctx.globalAlpha = strong.has(lane.line.id) ? 1 : 0.5;
        ctx.fillStyle = lane.line.color;
        ctx.beginPath();
        ctx.arc(flat ? x : x + lane.offset, flat ? y - lane.offset : y, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      labels.push({ text: station.name ?? '駅', box, here, lit, flat });
    }
    // 駅名: 開いた駅から順に、重ならない所へ。置けなければ省く（拡大すると出る）
    const placed = labels.map(({ box }) => box);
    const clear = (r) => placed.every((b) => r[0] + r[2] <= b[0] || b[0] + b[2] <= r[0] || r[1] + r[3] <= b[1] || b[1] + b[3] <= r[1]);
    ctx.textBaseline = 'middle';
    const fontPx = 12 * textFactor(); // オプションの「文字の大きさ」に合わせる
    const lineH = fontPx + 4;
    for (const label of labels.sort((a, b) => b.here - a.here || b.lit - a.lit)) {
      ctx.font = `${label.here ? 700 : 400} ${fontPx}px ${family}`;
      const w = ctx.measureText(label.text).width + 6;
      const [bx, by, bw, bh] = label.box;
      const sides = [[bx + bw + 3, by + bh / 2 - lineH / 2, w, lineH], [bx - w - 3, by + bh / 2 - lineH / 2, w, lineH]];
      const ends = [[bx + bw / 2 - w / 2, by - lineH - 3, w, lineH], [bx + bw / 2 - w / 2, by + bh + 3, w, lineH]];
      const spots = label.flat ? [...ends, ...sides] : [...sides, ...ends]; // 線路と重ならない側から
      const inside = (r) => r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= this.canvas.clientWidth && r[1] + r[3] <= this.canvas.clientHeight;
      const spot = spots.find((r) => inside(r) && clear(r)) ?? (label.here ? spots[0] : null);
      if (!spot) continue;
      placed.push(spot);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#11161a';
      ctx.strokeText(label.text, spot[0] + 3, spot[1] + lineH / 2);
      ctx.fillStyle = label.here ? '#7fd6ff' : label.lit ? INK : FAINT;
      ctx.fillText(label.text, spot[0] + 3, spot[1] + lineH / 2);
    }
  }

  /** いま走っている列車の位置 */
  drawTrains(ctx, fit, rail) {
    for (const train of rail.trains.values()) {
      const head = train.trail?.[0];
      if (!head) continue;
      const s = train.gauge ?? 1;
      const x = fit.px((head.x + 0.5) * s);
      const y = fit.py((head.z + 0.5) * s);
      ctx.fillStyle = this.game.lines.get(train.lineId)?.color ?? FAINT;
      ctx.strokeStyle = '#11161a';
      ctx.lineWidth = 2;
      ctx.fillRect(x - 5, y - 5, 10, 10);
      ctx.strokeRect(x - 5, y - 5, 10, 10);
    }
  }

  /** 毎フレーム: 列車の位置を1秒に4回描き直す */
  update() {
    const now = performance.now();
    if (now - (this.lastDraw ?? 0) < 250) return;
    this.lastDraw = now;
    this.draw();
  }

  zoomBy(factor) {
    this.view.zoom = Math.max(1, Math.min(12, this.view.zoom * factor));
    if (this.view.zoom === 1) this.view = { zoom: 1, x: 0, z: 0 };
    this.draw();
  }

  /** ドラッグで動かす・ホイールで拡大・線を押すとその路線のリストへ */
  bindCanvas(canvas) {
    let from = null;
    canvas.addEventListener('pointerdown', (event) => {
      from = { x: event.clientX, y: event.clientY, vx: this.view.x, vz: this.view.z, moved: false };
      canvas.setPointerCapture?.(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!from) return;
      const ratio = canvas.clientWidth / canvas.getBoundingClientRect().width;
      const dx = (event.clientX - from.x) * ratio;
      const dy = (event.clientY - from.y) * ratio;
      if (!from.moved && Math.hypot(dx, dy) < 6) return;
      from.moved = true;
      const { scale } = this.fit(this.model(), canvas.clientWidth, canvas.clientHeight);
      this.view.x = from.vx - dx / scale;
      this.view.z = from.vz + dy / scale;
      this.draw();
    });
    canvas.addEventListener('pointerup', (event) => {
      const start = from;
      from = null;
      if (!start || start.moved) return;
      const rect = canvas.getBoundingClientRect();
      const ratio = canvas.clientWidth / rect.width;
      const line = this.lineAt((event.clientX - rect.left) * ratio, (event.clientY - rect.top) * ratio);
      if (!line) return;
      this.select('train', line.id);
      this.rerender();
    });
    canvas.addEventListener('pointercancel', () => { from = null; });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoomBy(event.deltaY < 0 ? 1.2 : 1 / 1.2);
    }, { passive: false });
  }

  /** 画面の点にいちばん近い路線（指でも押せる広さ） */
  lineAt(x, y) {
    let best = null;
    let near = 14;
    for (const { line, points } of this.hits ?? []) {
      for (let i = 1; i < points.length; i += 1) {
        const [a, b] = [points[i - 1], points[i]];
        const length = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
        const t = length ? Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / length)) : 0;
        const distance = Math.hypot(x - a.x - t * (b.x - a.x), y - a.y - t * (b.y - a.y));
        if (distance <= near) {
          near = distance;
          best = line;
        }
      }
    }
    return best;
  }
}
