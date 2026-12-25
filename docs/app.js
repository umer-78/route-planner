import { City, astar, bidirectional, dijkstra, directions, minutes, search, trap } from './router.js';
import {
  $,
  $$,
  clamp,
  css,
  h,
  lineChart,
  onResize,
  onSeen,
  onTheme,
  s,
  sharp,
  stage,
  still,
  tip,
  load as fetchData,
} from './viz.js';
import { animate, spring, stagger } from './motion.js';

const data = await fetchData('data/city.json');
const city = new City(data);
const N = data.cols;
const at = (row, col) => row * N + col;
const km = (v) => `${v.toFixed(1)} km`;
const count = (v) => v.toLocaleString('en');
const mins = (v) => (v >= 60 ? `${Math.floor(v / 60)} h ${Math.round(v % 60)} min` : `${Math.round(v)} min`);
const state = {
  start: at(28, 8),
  goal: at(2, 2),
  tool: 'start',
  jams: [],
  show: 'min',
  fast: null,
  short: null,
  version: 0,
  drive: 0,
};

// streets, by row and by column
const rowName = Array(N);
const colName = Array(N);
for (const e of city.edges) {
  if (e.name === 'Ring Motorway') continue;
  const a = city.nodes[e.from];
  const b = city.nodes[e.to];
  if (a.row === b.row) rowName[a.row] = e.name;
  else colName[a.col] = e.name;
}
const place = (i) => `${rowName[city.nodes[i].row]} and ${colName[city.nodes[i].col]}`;

// ═══ the plan ══════════════════════════════════════════════════
function plan() {
  state.fast = astar(city, state.start, state.goal, 'min');
  state.short = astar(city, state.start, state.goal, 'km');
  state.version++;
  state.drive = 0;
  state.drawn = 0;
  const { fast, short } = state;
  if (state.start === state.goal)
    $('#answer').textContent = 'The start and the end are the same junction. Move one of them.';
  else if (!fast.found)
    $('#answer').textContent = 'There’s no way through. The roads you closed cut the end off from the start.';
  else {
    const later = short.min - fast.min;
    const further = fast.km - short.km;
    $('#answer').textContent =
      later < 0.05
        ? `Here the shortest route is also the fastest: ${km(short.km)} in ${mins(short.min)}.`
        : `The fastest route is ${further < 0.05 ? 'no longer' : `${km(further)} longer`} and gets you there ${later < 1 ? `${Math.round(later * 60)} seconds` : mins(later)} sooner.`;
  }
  const way = (r) => {
    const m = r.edges.filter((e) => e.speed === 100).reduce((q, e) => q + e.km, 0);
    return `${new Set(r.edges.map((e) => e.name)).size} roads${m ? `, ${km(m)} of it motorway` : ', no motorway'}`;
  };
  $('#routes').replaceChildren(
    ...[
      ['min', 'Fastest', fast, '--c2'],
      ['km', 'Shortest', short, '--c1'],
    ].map(([k, name, r, c]) =>
      h(
        'button',
        {
          type: 'button',
          class: 'route',
          style: { '--c': `var(${c})` },
          'aria-pressed': String(state.show === k),
          onclick: () => {
            state.show = k;
            plan();
          },
        },
        h('span', { class: 'r-name' }, h('i'), name),
        h('b', {}, r.found ? mins(r.min) : 'No route'),
        h('span', { class: 'r-km' }, r.found ? km(r.km) : ''),
        h('span', { class: 'r-way' }, r.found ? way(r) : 'Reopen a road to get through'),
        h('span', { class: 'r-way' }, `Looked at ${count(r.stats.expanded)} of 1,600 junctions to find it`),
      ),
    ),
  );
  const chosen = state.show === 'min' ? fast : short;
  $('#stepsH').textContent = state.show === 'min' ? 'Directions, fastest route' : 'Directions, shortest route';
  $('#steps').replaceChildren(
    ...(chosen.found && chosen.edges.length
      ? [
          ...directions(city, chosen).map((d) =>
            h(
              'li',
              {},
              h('span', {}, `${d.turn} `, h('b', {}, d.name)),
              h(
                'em',
                {},
                `${d.km < 1 ? `${Math.round(d.km * 1000)} m` : km(d.km)}, ${d.min < 1 ? 'under a minute' : mins(d.min)}`,
              ),
            ),
          ),
          h('li', { class: 'end' }, h('span', {}, 'Arrive at ', h('b', {}, place(state.goal)))),
        ]
      : [h('li', {}, 'Nothing to drive yet.')]),
  );
  const shut = city.edges.some((e) => e.closed);
  const slow = state.jams.length;
  $('#clearRoads').hidden = !shut && !slow;
  $('#clearRoads').textContent = shut && slow ? 'Clear roads and traffic' : slow ? 'Clear traffic' : 'Reopen roads';
  for (const k of ['start', 'goal']) {
    $(`#${k}Row`).value = city.nodes[state[k]].row;
    $(`#${k}Col`).value = city.nodes[state[k]].col;
  }
  view.wake();
  race.reset();
  greedy();
}
for (const k of ['start', 'goal']) {
  rowName.forEach((n, i) => $(`#${k}Row`).append(h('option', { value: String(i) }, n)));
  colName.forEach((n, i) => $(`#${k}Col`).append(h('option', { value: String(i) }, n)));
  for (const part of ['Row', 'Col'])
    $(`#${k}${part}`).addEventListener('change', () => {
      state[k] = at(Number($(`#${k}Row`).value), Number($(`#${k}Col`).value));
      plan();
    });
}
function jam() {
  city.edges.forEach((e) => {
    e.slow = 1;
  });
  for (const j of state.jams) {
    const c = city.nodes[j];
    for (const e of city.edges) {
      const a = city.nodes[e.from];
      const b = city.nodes[e.to];
      if (Math.hypot((a.row + b.row) / 2 - c.row, (a.col + b.col) / 2 - c.col) < 4.2) e.slow = 0.2;
    }
  }
}
const TIPS = {
  start: 'Click a junction to move the start.',
  goal: 'Click a junction to move the end.',
  close: 'Click a road to close it, and again to reopen it.',
  jam: 'Click to add slow traffic, down to a fifth of the usual speed. Click a jam to clear it.',
};
function setTool(t) {
  state.tool = t;
  $$('#tool button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t)));
  $('#mapTip').textContent = TIPS[t];
}
$('#tool').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) setTool(b.dataset.t);
});
function use(row, col) {
  const r = clamp(Math.round(row), 0, N - 1);
  const c = clamp(Math.round(col), 0, N - 1);
  const node = at(r, c);
  if (state.tool === 'start' || state.tool === 'goal') {
    state[state.tool] = node;
    if (state.tool === 'start' && !state.moved) {
      state.moved = true;
      setTool('goal');
    }
  } else if (state.tool === 'close') {
    let best = null;
    let d0 = 0.6;
    for (const e of city.edges) {
      const a = city.nodes[e.from];
      const b = city.nodes[e.to];
      if (e.from > e.to || e.name === 'Ring Motorway') continue;
      const d = Math.hypot((a.row + b.row) / 2 - row, (a.col + b.col) / 2 - col);
      if (d < d0) {
        d0 = d;
        best = e;
      }
    }
    const ring = row < -0.3 || row > N - 0.7 || col < -0.3 || col > N - 0.7;
    if (ring)
      best =
        city.edges.find((e) => {
          const a = city.nodes[e.from];
          const b = city.nodes[e.to];
          return (
            e.name === 'Ring Motorway' &&
            row >= Math.min(a.row, b.row) - 0.8 &&
            row <= Math.max(a.row, b.row) + 0.8 &&
            col >= Math.min(a.col, b.col) - 0.8 &&
            col <= Math.max(a.col, b.col) + 0.8
          );
        }) || best;
    if (!best) return;
    const on = !best.closed;
    city.road(best).forEach((e) => {
      e.closed = on;
    });
    $('#mapTip').textContent = `${on ? 'Closed' : 'Reopened'} a stretch of ${best.name}.`;
  } else {
    const near = state.jams.findIndex((j) => Math.hypot(city.nodes[j].row - r, city.nodes[j].col - c) < 3);
    if (near >= 0) state.jams.splice(near, 1);
    else state.jams.push(node);
    jam();
  }
  plan();
}
$('#swap').addEventListener('click', () => {
  [state.start, state.goal] = [state.goal, state.start];
  plan();
});
$('#another').addEventListener('click', () => {
  let a;
  let b;
  do {
    a = Math.floor(Math.random() * 1600);
    b = Math.floor(Math.random() * 1600);
  } while (city.distance(a, b) < 9);
  state.start = a;
  state.goal = b;
  plan();
});
$('#clearRoads').addEventListener('click', () => {
  city.edges.forEach((e) => {
    e.closed = false;
  });
  state.jams = [];
  jam();
  plan();
});
$('#drive').addEventListener('click', () => {
  if (!state.fast.found) return;
  state.drive = 1e-6;
  state.drawn = 1e9;
  view.wake();
});
$('#tilt').addEventListener('click', (e) => {
  const top = e.target.getAttribute('aria-pressed') !== 'true';
  e.target.setAttribute('aria-pressed', String(top));
  e.target.textContent = top ? 'View at an angle' : 'View from above';
  view.aim = top ? [0, 1.5] : [-0.55, 0.86];
  view.wake();
});

// ═══ the city in 3D ════════════════════════════════════════════
const U = 0.42;
const X = (col) => (col - (N - 1) / 2) * U;
const Z = (row) => -(row - (N - 1) / 2) * U;
const OUT = 0.36;
// a stretch of road as points; the ring runs just outside the grid
function line(e) {
  const a = city.nodes[e.from];
  const b = city.nodes[e.to];
  const p = [X(a.col), Z(a.row)];
  const q = [X(b.col), Z(b.row)];
  if (e.name !== 'Ring Motorway') return [p, q];
  const side = a.row === b.row ? [0, a.row === 0 ? OUT : -OUT] : [a.col === 0 ? -OUT : OUT, 0];
  return [p, [p[0] + side[0], p[1] + side[1]], [q[0] + side[0], q[1] + side[1]], q];
}
const phone = matchMedia('(max-width: 720px)').matches;
const view = stage(
  $('#city'),
  ({ THREE, root, colour, label }) => {
    const bg = colour('--w-bg-2');
    const ink = colour('--w-ink');
    const panel = colour('--w-panel');
    const fastC = colour('--c2');
    const shortC = colour('--c1');
    const ringC = colour('--c4');
    const bad = colour('--c8');
    const look = colour('--c3');
    const box = new THREE.BoxGeometry(1, 1, 1);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const sz = new THREE.Vector3();
    const tone = new THREE.Color();
    const span = N * U;
    const flat = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, ...o });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span + 3, span + 3).rotateX(-Math.PI / 2), flat(bg));
    ground.position.y = -0.02;
    root.add(ground);
    const bar = (mesh, i, a, b, y, wide, tall) => {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      q.setFromAxisAngle(up, Math.atan2(-dz, dx));
      m.compose(p.set((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2), q, sz.set(Math.hypot(dx, dz) + wide * 0.9, tall, wide));
      mesh.setMatrixAt(i, m);
    };
    // buildings
    let seed = 9;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const lots = [];
    for (let r = 0; r < N - 1; r++)
      for (let c = 0; c < N - 1; c++) {
        const mid = Math.hypot(r - 19, c - 19) / 27;
        for (const [ox, oz] of [
          [-0.09, -0.09],
          [0.09, -0.09],
          [-0.09, 0.09],
          [0.09, 0.09],
        ])
          if (rnd() > 0.28)
            lots.push([
              X(c + 0.5) + ox,
              Z(r + 0.5) + oz,
              0.03 + rnd() ** 3 * (0.42 - mid * 0.3) + 0.04 * rnd(),
              0.11 + rnd() * 0.05,
            ]);
      }
    const blocks = new THREE.InstancedMesh(box, flat(0xffffff), lots.length);
    q.identity();
    lots.forEach(([x, z, tall, w], i) => {
      m.compose(p.set(x, tall / 2, z), q, sz.set(w, tall, w));
      blocks.setMatrixAt(i, m);
      blocks.setColorAt(i, tone.copy(panel).lerp(ink, 0.07 + tall * 0.12));
    });
    root.add(blocks);
    // roads, once per two-way stretch
    const roads = city.edges.filter((e) => e.from < e.to || !city.out[e.to].some((b) => b.to === e.from));
    const segs = roads.flatMap((e) => {
      const l = line(e);
      return l.slice(1).map((b, i) => [e, l[i], b]);
    });
    const net = new THREE.InstancedMesh(box, flat(0xffffff), segs.length);
    segs.forEach(([e, a, b], i) =>
      bar(net, i, a, b, e.speed === 100 ? 0.02 : 0, e.speed === 100 ? 0.13 : e.speed === 60 ? 0.095 : 0.055, 0.02),
    );
    root.add(net);
    const looked = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10),
      new THREE.MeshBasicMaterial({ color: look, transparent: true, opacity: 0.75, depthTest: false }),
      1600,
    );
    looked.count = 0;
    root.add(looked);
    const ribbon = (c) => {
      const mesh = new THREE.InstancedMesh(
        box,
        new THREE.MeshLambertMaterial({
          color: c,
          emissive: c,
          emissiveIntensity: 0.35,
          depthTest: false,
          transparent: true,
        }),
        400,
      );
      mesh.renderOrder = 2;
      mesh.count = 0;
      mesh.frustumCulled = false;
      root.add(mesh);
      return mesh;
    };
    const shortR = ribbon(shortC);
    const fastR = ribbon(fastC);
    const pin = () => {
      const g = new THREE.Group();
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.9, 8), flat(ink));
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), flat(ink));
      stem.position.y = 0.45;
      head.position.y = 0.95;
      g.add(stem, head);
      root.add(g);
      return g;
    };
    const pins = { start: pin(), goal: pin() };
    const tags = { start: label('Start', 'pin'), goal: label('End', 'pin') };
    const car = (c) => {
      const g = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.16, 0.18),
        new THREE.MeshLambertMaterial({
          color: c,
          emissive: c,
          emissiveIntensity: 0.5,
          depthTest: false,
          transparent: true,
        }),
      );
      g.renderOrder = 3;
      g.visible = false;
      root.add(g);
      return g;
    };
    const cars = [car(fastC), car(shortC)];
    const clocks = [label('', 'clock'), label('', 'clock')];
    const jams = new THREE.Group();
    root.add(jams);
    let seen = -1;
    let legs = [];
    let order = [];
    const refresh = () => {
      seen = state.version;
      segs.forEach(([e], i) =>
        net.setColorAt(
          i,
          e.closed
            ? tone.copy(bad)
            : e.slow < 1
              ? tone.copy(bad).lerp(ringC, 0.6)
              : tone.copy(e.speed === 100 ? ringC : bg).lerp(ink, e.speed === 100 ? 0 : e.speed === 60 ? 0.42 : 0.2),
        ),
      );
      net.instanceColor.needsUpdate = true;
      order = state.fast.order;
      legs = [
        [shortR, state.short, 0.04, 0.2],
        [fastR, state.fast, 0.075, 0.12],
      ].map(([mesh, r, y, wide]) => {
        const pts = r.edges
          .flatMap((e) => {
            const l = line(e);
            return l.slice(1).map((b, i) => ({
              a: l[i],
              b,
              min:
                minutes(e) *
                (Math.hypot(b[0] - l[i][0], b[1] - l[i][1]) /
                  l.slice(1).reduce((t, z, j) => t + Math.hypot(z[0] - l[j][0], z[1] - l[j][1]), 0)),
            }));
          })
          .slice(0, 400);
        pts.forEach((g, i) => bar(mesh, i, g.a, g.b, y, wide, 0.05));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.count = 0;
        return { mesh, pts, r };
      });
      for (const k of ['start', 'goal']) {
        const n = city.nodes[state[k]];
        pins[k].position.set(X(n.col), 0, Z(n.row));
        tags[k].set(X(n.col), 1.4, Z(n.row));
      }
      q.identity();
      order.forEach(({ node }, i) => {
        const n = city.nodes[node];
        m.compose(p.set(X(n.col), 0.02, Z(n.row)), q, sz.set(1, 1, 1));
        looked.setMatrixAt(i, m);
      });
      looked.instanceMatrix.needsUpdate = true;
      jams.clear();
      for (const j of state.jams) {
        const n = city.nodes[j];
        const d = new THREE.Mesh(
          new THREE.CylinderGeometry(4.2 * U, 4.2 * U, 0.02, 40),
          new THREE.MeshBasicMaterial({ color: bad, transparent: true, opacity: 0.16, depthWrite: false }),
        );
        d.position.set(X(n.col), 0.03, Z(n.row));
        jams.add(d);
      }
      cars.forEach((c) => {
        c.visible = false;
      });
      clocks.forEach((c) => c.text(''));
    };
    const along = (pts, t) => {
      let u = t;
      for (const g of pts) {
        if (u <= g.min) return [g, u / g.min];
        u -= g.min;
      }
      return [pts.at(-1), 1];
    };
    return {
      frame(t, dt, st) {
        if (!state.fast) return false;
        if (seen !== state.version) refresh();
        let busy = false;
        if (view.aim) {
          const [yaw, pitch] = view.aim;
          const k = still() ? 1 : 0.12;
          st.yaw += (yaw - st.yaw) * k;
          st.pitch += (pitch - st.pitch) * k;
          busy = true;
          if (Math.abs(yaw - st.yaw) + Math.abs(pitch - st.pitch) < 0.01) view.aim = null;
        }
        state.drawn = still() ? 1e9 : (state.drawn || 0) + dt;
        const u = state.drawn;
        const find = clamp(u / 0.9, 0, 1);
        const draw = clamp((u - 0.7) / 0.9, 0, 1);
        looked.count = Math.round(order.length * find);
        legs.forEach((l) => {
          l.mesh.count = Math.round(l.pts.length * draw);
        });
        if (draw < 1) busy = true;
        if (state.drive && legs[1].pts.length) {
          const full = state.short.min;
          state.drive += (dt / (still() ? 0.001 : 7)) * full;
          const now = Math.min(state.drive, full);
          busy = now < full;
          [legs[1], legs[0]].forEach((l, i) => {
            const [g, k] = along(l.pts, Math.min(now, l.r.min));
            const x = g.a[0] + (g.b[0] - g.a[0]) * k;
            const z = g.a[1] + (g.b[1] - g.a[1]) * k;
            cars[i].visible = true;
            cars[i].position.set(x, 0.18 + (i ? 0 : 0.02), z);
            cars[i].rotation.y = Math.atan2(-(g.b[1] - g.a[1]), g.b[0] - g.a[0]);
            clocks[i]
              .set(x, 0.62 + i * 0.3, z)
              .text(now >= l.r.min ? `${i ? 'Shortest' : 'Fastest'}: ${mins(l.r.min)}` : mins(now));
          });
        }
        return busy;
      },
      pick(ray, e, what) {
        if (!ray) {
          tip.hide();
          return;
        }
        const hit = ray.intersectObject(ground)[0];
        if (!hit) {
          tip.hide();
          return;
        }
        const col = hit.point.x / U + (N - 1) / 2;
        const row = -hit.point.z / U + (N - 1) / 2;
        if (what === 'click') use(row, col);
        else {
          const n = at(clamp(Math.round(row), 0, N - 1), clamp(Math.round(col), 0, N - 1));
          tip.show(e.clientX, e.clientY, place(n));
        }
      },
    };
  },
  {
    distance: phone ? 27 : 29,
    lift: phone ? 0.02 : 0.1,
    yaw: -0.55,
    pitch: phone ? 1.05 : 0.86,
    minPitch: 0.35,
    maxPitch: 1.5,
    sway: 0.03,
    fov: 38,
  },
);

// ═══ the race ══════════════════════════════════════════════════
const race = (() => {
  const lanes = [
    ['Dijkstra', dijkstra],
    ['A*', astar],
    ['From both ends', bidirectional],
  ].map(([name, run]) => {
    const c = h('canvas', { role: 'img' });
    const n = h('b', {}, '0');
    const note = h('span', {}, '');
    $('#lanes').append(
      h('figure', {}, h('figcaption', {}, h('strong', {}, name), h('span', {}, n, ' looked at')), c, note),
    );
    return { name, run, c, n, note };
  });
  let kind = 'km';
  let now = 0;
  let most = 1;
  let playing = 0;
  let stale = true;
  const paint = () => {
    const a = css('--c3');
    const b = css('--c7');
    const base = css('--w-ink', 0.16);
    const big = css('--w-ink', 0.34);
    const end = css('--w-ink');
    const hot = css('--c2');
    const route = css(kind === 'km' ? '--c1' : '--c2');
    for (const l of lanes) {
      const w = l.c.clientWidth;
      if (!w) return;
      const c = sharp(l.c, w, w);
      const k = w / (N + 1);
      const px = (i) => [(city.nodes[i].col + 1) * k, w - (city.nodes[i].row + 1) * k];
      const done = now >= l.r.order.length;
      for (const [wide, tone] of [
        [false, base],
        [true, big],
      ]) {
        c.strokeStyle = `${tone}`;
        c.lineWidth = wide ? 1.1 : 0.7;
        c.beginPath();
        for (const e of city.edges)
          if (e.from < e.to && e.speed !== 100 && (e.speed === 60) === wide && !e.closed) {
            c.moveTo(...px(e.from));
            c.lineTo(...px(e.to));
          }
        c.stroke();
      }
      const upto = Math.min(now, l.r.order.length);
      for (let i = 0; i < upto; i++) {
        const o = l.r.order[i];
        const [x, y] = px(o.node);
        const fresh = !done && upto - i < 26;
        c.fillStyle = `${fresh ? hot : o.side ? b : a}`;
        c.beginPath();
        c.arc(x, y, k * (fresh ? 0.46 : 0.36), 0, 7);
        c.fill();
      }
      if (done && l.r.found) {
        c.strokeStyle = css('--w-panel').toString();
        c.lineWidth = k * 0.95;
        c.lineJoin = c.lineCap = 'round';
        for (const pass of [0, 1]) {
          if (pass) {
            c.strokeStyle = `${route}`;
            c.lineWidth = k * 0.5;
          }
          c.beginPath();
          l.r.nodes.forEach((n, i) => (i ? c.lineTo(...px(n)) : c.moveTo(...px(n))));
          c.stroke();
        }
      }
      for (const n of [state.start, state.goal]) {
        c.beginPath();
        c.arc(...px(n), k * 0.75, 0, 7);
        c.fillStyle = `${end}`;
        c.fill();
      }
      l.n.textContent = count(upto);
      l.note.textContent = !done
        ? 'Searching'
        : l.r.found
          ? `Done. ${kind === 'km' ? km(l.r.km) : mins(l.r.min)}`
          : 'Done. No route.';
      l.c.setAttribute('aria-label', `${l.name}: ${upto} of 1,600 junctions looked at${done ? ', finished' : ''}`);
    }
  };
  const say = () => {
    const [d, a, b] = lanes.map((l) => l.r.stats.expanded);
    const finished = now >= most;
    $('#raceSays').textContent = !lanes[0].r.found
      ? 'None of them can get through, so each one searches everything it can reach before giving up.'
      : finished
        ? `Same answer, three amounts of work: A* looked at ${a < d ? `${Math.round((1 - a / d) * 100)}% fewer junctions than Dijkstra` : 'as many junctions as Dijkstra'}, and searching from both ends ${b < d ? `${Math.round((1 - b / d) * 100)}% fewer` : 'no fewer'}.${kind === 'min' && a > d * 0.7 ? ' Looking for the fastest route, A* has to allow for a motorway around every corner, so its guess is weak and it saves less.' : ''}`
        : '';
  };
  const run = () => {
    lanes.forEach((l) => {
      l.r = l.run(city, state.start, state.goal, kind);
    });
    most = Math.max(1, ...lanes.map((l) => l.r.order.length));
    $('#raceAt').max = most;
    stale = false;
  };
  const set = (v) => {
    now = clamp(Math.round(v), 0, most);
    $('#raceAt').value = now;
    $('#raceAtV').textContent = count(now);
    paint();
    say();
  };
  const stop = () => {
    playing = 0;
    $('#raceGo').textContent = 'Race again';
  };
  const go = () => {
    if (stale) run();
    if (still()) {
      set(most);
      stop();
      return;
    }
    playing = performance.now();
    $('#raceGo').textContent = 'Skip to the end';
    const from = playing;
    const step = (t) => {
      if (playing !== from) return;
      const u = clamp((t - from) / 4200, 0, 1);
      set(most * u);
      if (u < 1) requestAnimationFrame(step);
      else {
        stop();
        animate(
          $$('#lanes figure > span'),
          { transform: ['translateY(6px)', 'translateY(0px)'] },
          { type: spring, duration: 0.5, delay: stagger(0.08) },
        );
      }
    };
    requestAnimationFrame(step);
  };
  $('#raceGo').addEventListener('click', () => {
    if (playing) {
      stop();
      set(most);
    } else go();
  });
  $('#raceAt').addEventListener('input', (e) => {
    stop();
    set(Number(e.target.value));
  });
  $('#raceKind').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    kind = b.dataset.k;
    $$('#raceKind button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    run();
    set(0);
    go();
  });
  let shown = false;
  onSeen(
    $('#lanes'),
    () => {
      shown = true;
      run();
      go();
    },
    '-140px',
  );
  onResize($('#lanes'), () => {
    if (shown && !stale) paint();
  });
  onTheme(() => {
    if (shown) paint();
  });
  return {
    reset() {
      stale = true;
      if (shown) {
        run();
        set(most);
        stop();
      }
    },
  };
})();

// ═══ greed ═════════════════════════════════════════════════════
const W = data.weights;
const greedChart = lineChart($('#greedChart'), {
  height: 270,
  series: [
    {
      name: 'Average of 40 trips',
      color: 'var(--c3)',
      x: W.map((d) => d.weight),
      y: W.map((d) => d.expanded / W[0].expanded),
    },
  ],
  legend: true,
  marks: [{ x: 1.5, name: 'greed wins' }],
  x: {
    fmt: (v) => `×${v.toFixed(v % 0.5 ? 2 : 1)}`,
    label: 'How much the guess is exaggerated',
    ticks: [1, 1.5, 2, 2.5, 3],
  },
  y: { zero: true, fmt: (v) => `${v.toFixed(v % 1 ? 1 : 0)}×` },
  table: true,
  label: 'Work compared with the honest guess: junctions looked at rises between 1.05 and 1.4, then collapses at 1.5',
});
function greedy() {
  const w = Number($('#weight').value);
  const exact = astar(city, state.start, state.goal, 'km');
  const r = astar(city, state.start, state.goal, 'km', w);
  $('#weightV').textContent = `×${w.toFixed(2)}`;
  if (!r.found || state.start === state.goal) {
    $('#greedSays').textContent = 'Pick a trip with a way through to try this.';
    return;
  }
  const a = exact.stats.expanded;
  const b = r.stats.expanded;
  const worse = (r.cost / exact.cost - 1) * 100;
  $('#greedSays').textContent =
    w === 1
      ? `On your trip the honest guess looks at ${count(a)} junctions and is sure to find the shortest route.`
      : `On your trip it looks ${count(b)} times instead of ${count(a)}${r.stats.reexpanded ? `, ${count(r.stats.reexpanded)} of them at junctions it had already finished with` : ''}. The route is ${worse < 0.005 ? 'still the shortest' : `${worse.toFixed(2)}% longer than it needs to be`}.`;
  greedChart.update({ dots: [{ x: w, y: b / a, color: 'var(--w-ink)', r: 6 }] });
}
$('#weight').addEventListener('input', greedy);

// ═══ the trap ══════════════════════════════════════════════════
(() => {
  const { city: g, guess, start, goal } = trap();
  const name = (i) => g.nodes[i].name;
  const spots = [
    [46, 150],
    [250, 70],
    [150, 230],
    [354, 150],
  ];
  let reopen = false;
  let step = 0;
  let steps = [];
  const build = () => {
    const r = search(g, start, goal, { heuristic: (n) => guess[n], reopen });
    const best = [0, Infinity, Infinity, Infinity];
    const off = new Set();
    steps = r.order.map(({ node, g: so }) => {
      off.add(node);
      let extra = '';
      const again = node === 1 && best[1] === 7;
      for (const e of g.out[node]) {
        const v = so + e.km;
        if (v >= best[e.to]) continue;
        if (off.has(e.to)) {
          if (!reopen) {
            extra = `It offers a ${v} km way to ${name(e.to)}, better than ${best[e.to]}. But ${name(e.to)} is crossed off, so the offer is thrown away.`;
            continue;
          }
          off.delete(e.to);
          extra = `It offers a ${v} km way to ${name(e.to)}, better than ${best[e.to]}, so ${name(e.to)} goes back on the list.`;
        }
        best[e.to] = v;
      }
      return {
        node,
        best: best.slice(),
        off: new Set(off),
        text:
          node === goal
            ? `Reach G after ${so} km.${so === 12 ? ' That is the shortest there is.' : ' The shortest is 12.'}`
            : node === start
              ? `Begin at S. The guess says ${guess[node]} km to go.`
              : `Visit ${name(node)}${again ? ' again' : ''}, ${so} km from the start. The guess says ${guess[node]} km to go.`,
        extra,
      };
    });
    steps.path = r.nodes;
  };
  const draw = () => {
    const cur = steps[step - 1];
    const done = step === steps.length;
    const svg = s('svg', {
      viewBox: '0 0 400 300',
      role: 'img',
      'aria-label': 'Four junctions S, A, C and G. S to A is 8 km, S to C 5, C to A 2, A to G 5.',
    });
    svg.append(
      s(
        'defs',
        {},
        s(
          'marker',
          {
            id: 'ar',
            viewBox: '0 0 10 10',
            refX: 9,
            refY: 5,
            markerUnits: 'userSpaceOnUse',
            markerWidth: 13,
            markerHeight: 13,
            orient: 'auto-start-reverse',
          },
          s('path', { d: 'M0 0L10 5L0 10z', style: 'fill:var(--w-dim)' }),
        ),
      ),
    );
    for (const e of g.edges) {
      const [x1, y1] = spots[e.from];
      const [x2, y2] = spots[e.to];
      const d = Math.hypot(x2 - x1, y2 - y1);
      const ux = (x2 - x1) / d;
      const uy = (y2 - y1) / d;
      const i = steps.path.indexOf(e.from);
      const on = done && i >= 0 && steps.path[i + 1] === e.to;
      svg.append(
        s('line', {
          x1: x1 + ux * 27,
          y1: y1 + uy * 27,
          x2: x2 - ux * 30,
          y2: y2 - uy * 30,
          'marker-end': 'url(#ar)',
          style: `stroke:var(${on ? '--c2' : '--w-dim'});stroke-width:${on ? 5 : 1.8}`,
        }),
        s(
          'text',
          {
            x: (x1 + x2) / 2 + [-14, -28, 32, 44][e.id],
            y: (y1 + y2) / 2 + [-12, 12, 12, -6][e.id],
            'text-anchor': 'middle',
            class: 'km',
          },
          `${e.km} km`,
        ),
      );
    }
    g.nodes.forEach((n, i) => {
      const [x, y] = spots[i];
      const off = cur?.off.has(i);
      const now = cur?.node === i;
      const best = cur ? cur.best[i] : i ? Infinity : 0;
      svg.append(
        s('circle', {
          cx: x,
          cy: y,
          r: 25,
          style: `fill:var(${now ? '--w-ink' : '--w-panel'});stroke:var(${off ? '--w-dim' : '--w-ink'});stroke-width:2;${off && !now ? 'stroke-dasharray:3 3' : ''}`,
        }),
        s(
          'text',
          {
            x,
            y: y + 7,
            'text-anchor': 'middle',
            class: 'nm',
            style: `fill:var(${now ? '--w-bg' : off ? '--w-dim' : '--w-ink'})`,
          },
          n.name,
        ),
        s(
          'text',
          { x, y: y + (i < 2 ? -36 : 45), 'text-anchor': 'middle', class: 'best' },
          Number.isFinite(best) ? `best so far ${best}` : `guess ${guess[i]}`,
        ),
      );
    });
    $('#trapMap').replaceChildren(svg);
    $('#trapSteps').replaceChildren(
      ...steps.slice(0, step).map((q) => h('li', {}, q.text, q.extra && h('b', {}, ` ${q.extra}`))),
    );
    $('#trapNext').disabled = done;
    $('#trapNext').textContent = done ? 'Done' : step ? 'Next step' : 'Start';
  };
  $('#trapNext').addEventListener('click', () => {
    step = Math.min(steps.length, step + 1);
    draw();
  });
  $('#trapBack').addEventListener('click', () => {
    step = 0;
    draw();
  });
  $('#trapMode').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    reopen = b.dataset.m === 'yes';
    $$('#trapMode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    build();
    step = step ? steps.length : 0;
    draw();
  });
  build();
  draw();
})();

setTool('start');
plan();
