// The demo's searches against the Python package's own answers. Run with: node --test tests/web/*.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { City, astar, bidirectional, dijkstra, directions, search, trap } from '../../docs/router.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const data = load('../../docs/data/city.json');
const cases = load('./cases.json');
const city = () => new City(data);
const close = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-6, `${why}: ${a} is not ${b}`);

test('the network is the package’s: 1,600 intersections, 5,914 directed edges, 100 km/h at most', () => {
  const c = city();
  assert.deepEqual([c.nodes.length, c.edges.length, c.top], [1600, 5914, 100]);
});

test('every search matches Python on cost, and on what it looked at to get there', () => {
  const c = city();
  const run = { dijkstra, astar, bidirectional };
  for (const row of cases)
    for (const kind of ['km', 'min'])
      for (const [name, f] of Object.entries(run)) {
        const r = f(c, row.start, row.goal, kind);
        const [cost, expanded, pushed, peak] = row[`${name}_${kind}`];
        const why = `${name} ${kind} ${row.start}-${row.goal}`;
        close(r.cost, cost, why);
        assert.deepEqual([r.stats.expanded, r.stats.pushed, r.stats.peak], [expanded, pushed, peak], why);
        assert.equal(r.order.length, expanded, why);
      }
});

test('a greedier heuristic matches Python too, re-expansions included', () => {
  const c = city();
  for (const row of cases) {
    const r = astar(c, row.start, row.goal, 'km', 1.2);
    close(r.cost, row.greedy[0], 'greedy cost');
    assert.deepEqual([r.stats.expanded, r.stats.reexpanded], row.greedy.slice(1));
  }
});

test('closing roads never makes a route shorter, and closing all of them leaves no route', () => {
  const c = city();
  const before = dijkstra(c, 82, 1517);
  before.edges.slice(3, 6).forEach((e) =>
    c.road(e).forEach((r) => {
      r.closed = true;
    }),
  );
  const after = dijkstra(c, 82, 1517);
  assert.ok(after.found && after.cost >= before.cost);
  assert.ok(after.edges.every((e) => !e.closed));
  c.into[1517].forEach((e) => {
    e.closed = true;
  });
  for (const f of [dijkstra, astar, bidirectional]) assert.equal(f(c, 82, 1517).found, false);
});

test('A* stays exact in traffic: jams only slow roads down, so the guess is still never too high', () => {
  const c = city();
  c.edges.forEach((e, i) => {
    if (i % 3 === 0)
      c.road(e).forEach((r) => {
        r.slow = 0.2;
      });
  });
  for (const { start, goal } of cases) {
    const a = dijkstra(c, start, goal, 'min');
    close(astar(c, start, goal, 'min').cost, a.cost, 'astar in traffic');
    close(bidirectional(c, start, goal, 'min').cost, a.cost, 'bidirectional in traffic');
  }
});

test('directions cover the whole route and only turn when the road changes', () => {
  const c = city();
  const r = astar(c, 82, 1517, 'min');
  const steps = directions(c, r);
  close(
    steps.reduce((s, d) => s + d.km, 0),
    r.km,
    'directions distance',
  );
  assert.match(steps[0].turn, /^Head /);
  assert.ok(steps.every((d, i) => !i || d.name !== steps[i - 1].name));
  assert.ok(steps.some((d) => d.name === 'Ring Motorway'));
});

test('the README’s trap: closing junctions for good gives 13, reopening them gives 12', () => {
  const { city: c, guess, start, goal } = trap();
  const h = (n) => guess[n];
  assert.equal(search(c, start, goal, { heuristic: h, reopen: false }).cost, 13);
  const r = search(c, start, goal, { heuristic: h });
  assert.deepEqual([r.cost, r.stats.reexpanded, r.nodes], [12, 1, [0, 2, 1, 3]]);
});
