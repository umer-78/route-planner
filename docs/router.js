// The browser half of routeplanner: the searches of src/routeplanner/search.py over the same road network.
// One search function; Dijkstra is A* with a zero heuristic. Every search can also record its expansions in
// order, which is what the page draws. tests/web compares routes and counts with the Python package.

const EARTH = 6371.0088;
const RAD = Math.PI / 180;
export function haversine(a, b) {
  const la = a.lat * RAD;
  const lb = b.lat * RAD;
  const s = Math.sin((lb - la) / 2) ** 2 + Math.cos(la) * Math.cos(lb) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.sqrt(s));
}

export class City {
  // data.out[node] = [target, metres * 10, speed index, name index, ...] for every road leaving the node
  constructor(data) {
    Object.assign(this, { rows: data.rows, cols: data.cols, names: data.names });
    this.nodes = Array.from({ length: data.rows * data.cols }, (_, i) => ({
      id: i,
      row: Math.floor(i / data.cols),
      col: i % data.cols,
      lat: data.south + Math.floor(i / data.cols) * data.dlat,
      lon: data.west + (i % data.cols) * data.dlon,
    }));
    this.edges = [];
    this.out = this.nodes.map(() => []);
    this.into = this.nodes.map(() => []);
    data.out.forEach((list, from) => {
      for (let k = 0; k < list.length; k += 4)
        this.addEdge(from, list[k], list[k + 1] / 1e4, data.speeds[list[k + 2]], data.names[list[k + 3]]);
    });
    this.top = Math.max(...this.edges.map((e) => e.speed));
  }
  addEdge(from, to, km, speed, name = '') {
    const e = { id: this.edges.length, from, to, km, speed, name, closed: false, slow: 1 };
    this.edges.push(e);
    this.out[from].push(e);
    this.into[to].push(e);
    return e;
  }
  distance(a, b) {
    return haversine(this.nodes[a], this.nodes[b]);
  }
  // a closure or a jam applies to both directions of a road
  road(e) {
    return this.out[e.to].filter((r) => r.to === e.from && r.name === e.name && r.speed === e.speed).concat(e);
  }
  label(i) {
    const { row, col } = this.nodes[i];
    const street = (list, k) => list.find((e) => k(e))?.name;
    const all = this.out[i].filter((e) => e.name !== 'Ring Motorway');
    return (
      [street(all, (e) => this.nodes[e.to].row === row), street(all, (e) => this.nodes[e.to].col === col)]
        .filter(Boolean)
        .join(' & ') || `row ${row + 1}, column ${col + 1}`
    );
  }
}
export const minutes = (e) => (60 * e.km) / (e.speed * e.slow);
export const COSTS = { km: (e) => e.km, min: minutes };

class Heap {
  // smallest key first, and first come first served between equals, like heapq on (key, counter, node)
  constructor() {
    this.k = [];
    this.c = [];
    this.v = [];
  }
  get size() {
    return this.v.length;
  }
  get top() {
    return this.k[0];
  }
  less(i, j) {
    return this.k[i] < this.k[j] || (this.k[i] === this.k[j] && this.c[i] < this.c[j]);
  }
  swap(i, j) {
    for (const a of [this.k, this.c, this.v]) [a[i], a[j]] = [a[j], a[i]];
  }
  push(key, count, value) {
    this.k.push(key);
    this.c.push(count);
    this.v.push(value);
    let i = this.size - 1;
    while (i && this.less(i, (i - 1) >> 1)) {
      this.swap(i, (i - 1) >> 1);
      i = (i - 1) >> 1;
    }
  }
  pop() {
    const out = this.v[0];
    const n = this.size - 1;
    this.swap(0, n);
    this.k.pop();
    this.c.pop();
    this.v.pop();
    for (let i = 0; ;) {
      let m = i;
      for (const j of [2 * i + 1, 2 * i + 2]) if (j < n && this.less(j, m)) m = j;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return out;
  }
}

const blank = () => ({ expanded: 0, pushed: 0, relaxed: 0, reexpanded: 0, peak: 0 });
function finish(edges, start, cost, stats, order) {
  return {
    found: edges !== null,
    edges: edges || [],
    nodes: edges ? [start, ...edges.map((e) => e.to)] : [],
    cost: edges ? edges.reduce((s, e) => s + cost(e), 0) : Infinity,
    km: (edges || []).reduce((s, e) => s + e.km, 0),
    min: (edges || []).reduce((s, e) => s + minutes(e), 0),
    stats,
    order,
  };
}

// heuristic(node, goal) defaults to nothing, which is Dijkstra. `order` lists what was expanded: { node, g, side }
export function search(city, start, goal, { cost = COSTS.km, heuristic = () => 0, reopen = true } = {}) {
  const stats = blank();
  const order = [];
  const best = new Map([[start, 0]]);
  const came = new Map();
  const closed = new Set();
  const q = new Heap();
  let count = 1;
  q.push(heuristic(start, goal), 0, start);
  stats.pushed = 1;
  while (q.size) {
    stats.peak = Math.max(stats.peak, q.size);
    const node = q.pop();
    if (closed.has(node)) continue; // a stale duplicate: the better entry came out first
    closed.add(node);
    stats.expanded++;
    order.push({ node, g: best.get(node), side: 0 });
    if (node === goal) {
      const path = [];
      for (let n = goal; n !== start;) {
        const e = came.get(n);
        path.push(e);
        n = e.from;
      }
      return finish(path.reverse(), start, cost, stats, order);
    }
    for (const e of city.out[node]) {
      if (e.closed) continue;
      stats.relaxed++;
      const g = best.get(node) + cost(e);
      if (g >= (best.get(e.to) ?? Infinity)) continue;
      if (closed.has(e.to)) {
        if (!reopen) continue;
        closed.delete(e.to);
        stats.reexpanded++;
      }
      best.set(e.to, g);
      came.set(e.to, e);
      stats.pushed++;
      q.push(g + heuristic(e.to, goal), ++count, e.to);
    }
  }
  return finish(null, start, cost, stats, order);
}
export const dijkstra = (city, a, b, kind = 'km') => search(city, a, b, { cost: COSTS[kind] });
// straight-line distance, turned into minutes at the fastest speed anywhere for the time model: never an overestimate
export function astar(city, a, b, kind = 'km', weight = 1) {
  const per = weight * (kind === 'km' ? 1 : 60 / city.top);
  return search(city, a, b, { cost: COSTS[kind], heuristic: (n, g) => per * city.distance(n, g) });
}

export function bidirectional(city, start, goal, kind = 'km') {
  const cost = COSTS[kind];
  const stats = blank();
  const order = [];
  if (start === goal) return finish([], start, cost, stats, order);
  const F = { g: new Map([[start, 0]]), came: new Map(), done: new Set(), q: new Heap() };
  const B = { g: new Map([[goal, 0]]), came: new Map(), done: new Set(), q: new Heap() };
  let count = 0;
  let best = Infinity;
  let meet = null;
  F.q.push(0, 0, start);
  B.q.push(0, 0, goal);
  stats.pushed = 2;
  while (F.q.size && B.q.size) {
    stats.peak = Math.max(stats.peak, F.q.size + B.q.size);
    if (F.q.top + B.q.top >= best) break; // only now can no shorter meeting exist
    const forward = F.q.top <= B.q.top;
    const [me, other] = forward ? [F, B] : [B, F];
    const node = me.q.pop();
    if (me.done.has(node)) continue;
    me.done.add(node);
    stats.expanded++;
    order.push({ node, g: me.g.get(node), side: forward ? 0 : 1 });
    for (const e of forward ? city.out[node] : city.into[node]) {
      if (e.closed) continue;
      stats.relaxed++;
      const next = forward ? e.to : e.from;
      const g = me.g.get(node) + cost(e);
      if (g < (me.g.get(next) ?? Infinity)) {
        me.g.set(next, g);
        me.came.set(next, e);
        stats.pushed++;
        me.q.push(g, ++count, next);
      }
      if (other.g.has(next) && g + other.g.get(next) < best) {
        best = g + other.g.get(next);
        meet = next;
      }
    }
  }
  if (meet === null) return finish(null, start, cost, stats, order);
  const path = [];
  for (let n = meet; n !== start;) {
    const e = F.came.get(n);
    path.unshift(e);
    n = e.from;
  }
  for (let n = meet; n !== goal;) {
    const e = B.came.get(n);
    path.push(e);
    n = e.to;
  }
  return finish(path, start, cost, stats, order);
}

// a route as a person would say it: one line per road, with the turn onto it
export function directions(city, route) {
  const out = [];
  const way = (e) => {
    const a = city.nodes[e.from];
    const b = city.nodes[e.to];
    return Math.atan2(b.lon - a.lon, b.lat - a.lat);
  };
  const points = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  route.edges.forEach((e, i) => {
    const last = out.at(-1);
    const h = way(e);
    if (last && last.name === e.name) {
      last.km += e.km;
      last.min += minutes(e);
      return;
    }
    let turn = `Head ${points[Math.round(((h + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4)) % 8]} on`;
    if (i) {
      const d = ((h - way(route.edges[i - 1]) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      turn =
        Math.abs(d) < 0.4
          ? 'Carry on along'
          : Math.abs(d) > 2.7
            ? 'Turn back on'
            : d > 0
              ? 'Turn right onto'
              : 'Turn left onto';
    }
    out.push({ turn, name: e.name, km: e.km, min: minutes(e), speed: e.speed, from: e.from });
  });
  return out;
}

// the four-junction graph from the README, where the guess is never too high and still misleads
export function trap() {
  const nodes = ['S', 'A', 'C', 'G'];
  const city = Object.create(City.prototype);
  Object.assign(city, {
    nodes: nodes.map((name, id) => ({ id, name })),
    edges: [],
    out: nodes.map(() => []),
    into: nodes.map(() => []),
    top: 1,
  });
  for (const [a, b, km] of [
    ['S', 'A', 8],
    ['S', 'C', 5],
    ['C', 'A', 2],
    ['A', 'G', 5],
  ])
    city.addEdge(nodes.indexOf(a), nodes.indexOf(b), km, 60);
  return { city, guess: [2, 1, 7, 0], start: 0, goal: 3 };
}
