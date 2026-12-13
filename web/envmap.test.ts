import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildGraph, fitView, layoutGraph, matchNodes, placeState, routeOf, zoomAt, type MapPlace } from "./envmap.ts";

// The rules the phone apps share: web/envmap.cases.json (iOS EnvMapTests, Android EnvMapTest run the same cases).
const C = JSON.parse(fs.readFileSync(new URL("./envmap.cases.json", import.meta.url), "utf8"));
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);
type CasePlace = { id: string; name: string; default: boolean; tasks: number; ok: boolean; ssh: string | null; mac: boolean };
const placesOf = (l: CasePlace[]): MapPlace[] => l.map((p) => ({ id: p.id, name: p.name, default: p.default, tasks: p.tasks, ssh: p.ssh ?? undefined, mac: p.mac || undefined, status: { ok: p.ok } }));
const graphOf = (g: { places: CasePlace[]; client: { name: string; icon: "phone"; route: string }; hubFallback: string }) => buildGraph(placesOf(g.places), g.client, g.hubFallback);

test("how the page reaches the service", () => {
  for (const r of C.routes) assert.equal(routeOf(r.host), r.route, r.host);
  assert.equal(routeOf("100.127.255.1"), "tailscale"); // private-scan: allow made-up address at the top of the tailnet range, for the test
  assert.equal(routeOf("100.200.0.7"), "web"); // private-scan: allow made-up address just outside the tailnet range, for the test
});

test("a place is in use, on standby or offline", () => {
  for (const s of C.states) assert.equal(placeState({ id: "x", name: "x", default: false, tasks: s.tasks, status: { ok: s.ok } }), s.state);
});

for (const g of C.graphs) {
  test(`graph and layouts: ${g.name}`, () => {
    const built = graphOf(g);
    assert.deepEqual(built.nodes.map((n) => ({ id: n.id, kind: n.kind, name: n.name, icon: n.icon, state: n.state, tasks: n.tasks, isDefault: n.isDefault, via: n.via ?? null })), g.nodes);
    assert.deepEqual(built.edges, g.edges);
    const col = layoutGraph(built, "col", C.titles);
    assert.deepEqual(col.boxes, g.col.boxes);
    assert.equal(col.width, g.col.width);
    assert.equal(col.height, g.col.height);
    assert.deepEqual(col.edges.map((e) => ({ from: e.from, to: e.to, d: e.d, mid: e.mid ?? null })), g.col.edges);
    const row = layoutGraph(built, "row", C.titles);
    assert.deepEqual(row.boxes, g.row.boxes);
    assert.equal(row.width, g.row.width);
    assert.deepEqual(row.titles, g.row.titles);
  });
}

test("Auto is no node; the hub shows even without a place", () => {
  const full = C.graphs.find((g: { name: string }) => g.name === "full");
  assert.deepEqual(graphOf(full).nodes.map((n) => n.id), ["client", "mac", "gpu", "old", "pc"]);
  const none = C.graphs.find((g: { name: string }) => g.name === "none");
  assert.deepEqual(graphOf(none).nodes.map((n) => n.name), ["This device", "This computer"]);
});

test("row layout: three columns, no overlap, edges from right to left", () => {
  const full = C.graphs.find((g: { name: string }) => g.name === "full");
  const l = layoutGraph(graphOf(full), "row", C.titles);
  const b = l.boxes;
  assert.ok(b.client.x + b.client.w < b.mac.x);
  assert.ok(b.mac.x + b.mac.w < b.gpu.x);
  assert.ok(b.gpu.y + b.gpu.h <= b.old.y && b.old.y + b.old.h <= b.pc.y);
  assert.equal(l.titles.length, 3);
  assert.ok(l.edges.every((e) => e.d.startsWith("M") && e.mid));
});

test("column layout: stacked, the others indented under the hub, fits a phone", () => {
  const full = C.graphs.find((g: { name: string }) => g.name === "full");
  const l = layoutGraph(graphOf(full), "col", C.titles);
  const b = l.boxes;
  assert.ok(b.client.y + b.client.h < b.mac.y);
  assert.ok(b.mac.y + b.mac.h < b.gpu.y && b.gpu.x > b.mac.x);
  assert.ok(l.width < 360);
});

test("fit: never above 1:1, centred, not below 0.3", () => {
  for (const f of C.fit) {
    const got = fitView(f.view, f.content);
    near(got.s, f.want.s);
    near(got.x, f.want.x);
    near(got.y, f.want.y);
  }
});

test("zoom keeps the point under the finger in place", () => {
  for (const z of C.zoom) {
    const got = zoomAt(z.v, z.factor, z.at);
    near(got.s, z.want.s);
    near(got.x, z.want.x);
    near(got.y, z.want.y);
  }
});

test("search: words in the name, the connection or the SSH address", () => {
  const full = C.graphs.find((g: { name: string }) => g.name === "full");
  const g = graphOf(full);
  for (const s of C.search) assert.deepEqual([...matchNodes(g.nodes, s.q)].sort(), [...s.want].sort(), s.q);
});
