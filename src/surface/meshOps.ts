/**
 * Mesh operations for the cortex surface asset: Taubin smoothing (no shrinkage), quadric-error decimation
 * (Garland & Heckbert 1997) with link-condition and normal-flip checks, compaction, and inflation with sulcal
 * depth (as FreeSurfer's inflated surface and ?h.sulc, simplified: iterative Laplacian smoothing, rescaled to the
 * original area, depth = displacement along the inflated normal).
 */
import { enclosedVolume, type Mesh, surfaceArea, vertexCount, vertexNeighbours, vertexNormals } from "./mesh";

/** Taubin λ|μ smoothing (Taubin 1995): alternating shrink/inflate Laplacian steps that keep the volume. */
export function taubinSmooth(m: Mesh, iterations: number, lambda = 0.5, mu = -0.53): Float32Array {
  const { offsets, list } = vertexNeighbours(m);
  let p = Float32Array.from(m.positions);
  let q = new Float32Array(p.length);
  const nv = vertexCount(m);
  for (let it = 0; it < 2 * iterations; it++) {
    const f = it % 2 === 0 ? lambda : mu;
    for (let v = 0; v < nv; v++) {
      const a = offsets[v], b = offsets[v + 1];
      if (b === a) {
        q[3 * v] = p[3 * v];
        q[3 * v + 1] = p[3 * v + 1];
        q[3 * v + 2] = p[3 * v + 2];
        continue;
      }
      let sx = 0, sy = 0, sz = 0;
      for (let k = a; k < b; k++) {
        const u = 3 * list[k];
        sx += p[u];
        sy += p[u + 1];
        sz += p[u + 2];
      }
      const n = b - a;
      q[3 * v] = p[3 * v] + f * (sx / n - p[3 * v]);
      q[3 * v + 1] = p[3 * v + 1] + f * (sy / n - p[3 * v + 1]);
      q[3 * v + 2] = p[3 * v + 2] + f * (sz / n - p[3 * v + 2]);
    }
    [p, q] = [q, p];
  }
  return p;
}

/** Keeps the largest edge-connected component and drops unused vertices. Returns the old index per new vertex. */
export function largestComponent(m: Mesh): { mesh: Mesh; kept: Uint32Array } {
  const nv = vertexCount(m), t = m.triangles;
  const parent = new Int32Array(nv).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let f = 0; f < t.length; f += 3) {
    const a = find(t[f]), b = find(t[f + 1]), c = find(t[f + 2]);
    parent[b] = a;
    parent[find(c)] = a;
  }
  const size = new Map<number, number>();
  for (let f = 0; f < t.length; f += 3) {
    const r = find(t[f]);
    size.set(r, (size.get(r) ?? 0) + 1);
  }
  let best = -1, bestN = -1;
  for (const [r, n] of size) if (n > bestN) [best, bestN] = [r, n];
  const keepFace: number[] = [];
  for (let f = 0; f < t.length; f += 3) if (find(t[f]) === best) keepFace.push(t[f], t[f + 1], t[f + 2]);
  return compact({ positions: m.positions, triangles: Uint32Array.from(keepFace) });
}

/** Removes unreferenced vertices. */
export function compact(m: Mesh): { mesh: Mesh; kept: Uint32Array } {
  const nv = vertexCount(m);
  const map = new Int32Array(nv).fill(-1);
  const kept: number[] = [];
  for (const v of m.triangles)
    if (map[v] < 0) {
      map[v] = kept.length;
      kept.push(v);
    }
  const positions = new Float32Array(3 * kept.length);
  kept.forEach((v, i) => positions.set(m.positions.subarray(3 * v, 3 * v + 3), 3 * i));
  return { mesh: { positions, triangles: Uint32Array.from(m.triangles, (v) => map[v]) }, kept: Uint32Array.from(kept) };
}

// ── Quadric-error decimation ─────────────────────────────────────────────────────────────────────────────────────

/** Min-heap of (cost, edge id) pairs. */
class Heap {
  cost: number[] = [];
  id: number[] = [];
  push(c: number, i: number) {
    const { cost, id } = this;
    let k = cost.length;
    cost.push(c);
    id.push(i);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (cost[p] <= c) break;
      cost[k] = cost[p];
      id[k] = id[p];
      k = p;
    }
    cost[k] = c;
    id[k] = i;
  }
  pop(): [number, number] | null {
    const { cost, id } = this;
    if (!cost.length) return null;
    const top: [number, number] = [cost[0], id[0]];
    const lc = cost.pop()!, li = id.pop()!;
    if (cost.length) {
      let k = 0;
      const n = cost.length;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && cost[c + 1] < cost[c]) c++;
        if (cost[c] >= lc) break;
        cost[k] = cost[c];
        id[k] = id[c];
        k = c;
      }
      cost[k] = lc;
      id[k] = li;
    }
    return top;
  }
}

/**
 * Edge-collapse decimation to about `targetVertices` vertices. Each collapse moves the surviving vertex to the
 * endpoint or midpoint with the smallest quadric error; collapses that would change the topology (link condition),
 * flip a face normal or create needle triangles are skipped. Returns the decimated mesh.
 */
export function decimate(m: Mesh, targetVertices: number): Mesh {
  const nv = vertexCount(m);
  const pos = Float64Array.from(m.positions);
  const tri = Int32Array.from(m.triangles);
  const nf = tri.length / 3;
  const faceAlive = new Uint8Array(nf).fill(1);
  const vertAlive = new Uint8Array(nv).fill(1);
  const vFaces: number[][] = Array.from({ length: nv }, () => []);
  for (let f = 0; f < nf; f++) for (let e = 0; e < 3; e++) vFaces[tri[3 * f + e]].push(f);
  // quadrics: symmetric 4×4 as 10 values
  const Q = new Float64Array(10 * nv);
  const faceNormal = (f: number, out: number[], moved = -1, to?: number[]) => {
    const P = (v: number, k: number) => (v === moved && to ? to[k] : pos[3 * v + k]);
    const a = tri[3 * f], b = tri[3 * f + 1], c = tri[3 * f + 2];
    const ux = P(b, 0) - P(a, 0), uy = P(b, 1) - P(a, 1), uz = P(b, 2) - P(a, 2);
    const vx = P(c, 0) - P(a, 0), vy = P(c, 1) - P(a, 1), vz = P(c, 2) - P(a, 2);
    out[0] = uy * vz - uz * vy;
    out[1] = uz * vx - ux * vz;
    out[2] = ux * vy - uy * vx;
    return Math.hypot(out[0], out[1], out[2]);
  };
  const n3 = [0, 0, 0];
  for (let f = 0; f < nf; f++) {
    const l = faceNormal(f, n3);
    if (l < 1e-12) continue;
    const a = n3[0] / l, b = n3[1] / l, c = n3[2] / l;
    const v0 = tri[3 * f];
    const d = -(a * pos[3 * v0] + b * pos[3 * v0 + 1] + c * pos[3 * v0 + 2]);
    const w = l / 2; // area weight
    const q = [a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d];
    for (let e = 0; e < 3; e++) {
      const v = tri[3 * f + e];
      for (let k = 0; k < 10; k++) Q[10 * v + k] += w * q[k];
    }
  }
  const err = (u: number, v: number, x: number, y: number, z: number) => {
    let s = 0;
    for (const w of [u, v]) {
      const q = 10 * w;
      s += Q[q] * x * x + 2 * Q[q + 1] * x * y + 2 * Q[q + 2] * x * z + 2 * Q[q + 3] * x + Q[q + 4] * y * y + 2 * Q[q + 5] * y * z + 2 * Q[q + 6] * y + Q[q + 7] * z * z + 2 * Q[q + 8] * z + Q[q + 9];
    }
    return s;
  };
  // candidate position: endpoint u, endpoint v or midpoint, whichever has the smallest error
  const best = (u: number, v: number): [number, number, number, number] => {
    const cands = [
      [pos[3 * u], pos[3 * u + 1], pos[3 * u + 2]],
      [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]],
      [(pos[3 * u] + pos[3 * v]) / 2, (pos[3 * u + 1] + pos[3 * v + 1]) / 2, (pos[3 * u + 2] + pos[3 * v + 2]) / 2],
    ];
    let bc = Infinity, bp = cands[2];
    for (const c of cands) {
      const e = err(u, v, c[0], c[1], c[2]);
      if (e < bc - 1e-12) [bc, bp] = [e, c];
    }
    const len2 = (pos[3 * u] - pos[3 * v]) ** 2 + (pos[3 * u + 1] - pos[3 * v + 1]) ** 2 + (pos[3 * u + 2] - pos[3 * v + 2]) ** 2;
    // tiny length term: prefers short edges where the error is zero (flat regions)
    return [Math.max(0, bc) + 1e-6 * len2, bp[0], bp[1], bp[2]];
  };
  const edgeU: number[] = [], edgeV: number[] = [], stampU: number[] = [], stampV: number[] = [];
  const stamp = new Uint32Array(nv);
  const heap = new Heap();
  const addEdge = (u: number, v: number) => {
    const id = edgeU.length;
    edgeU.push(u);
    edgeV.push(v);
    stampU.push(stamp[u]);
    stampV.push(stamp[v]);
    heap.push(best(u, v)[0], id);
  };
  const seen = new Set<number>();
  for (let f = 0; f < nf; f++)
    for (let e = 0; e < 3; e++) {
      const a = tri[3 * f + e], b = tri[3 * f + ((e + 1) % 3)];
      const key = a < b ? a * nv + b : b * nv + a;
      if (seen.has(key)) continue;
      seen.add(key);
      addEdge(Math.min(a, b), Math.max(a, b));
    }
  seen.clear();
  const ring = (v: number) => {
    const s = new Set<number>();
    for (const f of vFaces[v]) if (faceAlive[f]) for (let e = 0; e < 3; e++) s.add(tri[3 * f + e]);
    s.delete(v);
    return s;
  };
  let alive = nv;
  const nOld = [0, 0, 0], nNew = [0, 0, 0];
  while (alive > targetVertices) {
    const top = heap.pop();
    if (!top) break;
    const id = top[1];
    const u = edgeU[id], v = edgeV[id];
    if (!vertAlive[u] || !vertAlive[v]) continue;
    if (stampU[id] !== stamp[u] || stampV[id] !== stamp[v]) continue;
    // faces on the edge (must be exactly two) and link condition: common neighbours = the two opposite vertices
    const shared = vFaces[u].filter((f) => faceAlive[f] && (tri[3 * f] === v || tri[3 * f + 1] === v || tri[3 * f + 2] === v));
    if (shared.length !== 2) continue;
    const ru = ring(u), rv = ring(v);
    let common = 0;
    for (const x of ru) if (rv.has(x)) common++;
    if (common !== 2) continue;
    const [, x, y, z] = best(u, v);
    const to = [x, y, z];
    // no flipped or degenerate faces around u and v
    let ok = true;
    for (const w of [u, v]) {
      for (const f of vFaces[w]) {
        if (!faceAlive[f] || shared.includes(f)) continue;
        const l0 = faceNormal(f, nOld);
        const l1 = faceNormal(f, nNew, w, to);
        if (l1 < 1e-9 || (nOld[0] * nNew[0] + nOld[1] * nNew[1] + nOld[2] * nNew[2]) / (l0 * l1 || 1) < 0.3) {
          ok = false;
          break;
        }
        // needle check: area relative to the longest edge²
        const a = tri[3 * f], b = tri[3 * f + 1], c = tri[3 * f + 2];
        const P = (p: number, k: number) => (p === w ? to[k] : pos[3 * p + k]);
        let lmax = 0;
        for (const [p, q] of [[a, b], [b, c], [c, a]]) lmax = Math.max(lmax, (P(p, 0) - P(q, 0)) ** 2 + (P(p, 1) - P(q, 1)) ** 2 + (P(p, 2) - P(q, 2)) ** 2);
        if (l1 / lmax < 0.05) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
    }
    if (!ok) continue;
    // collapse v into u
    for (const f of shared) faceAlive[f] = 0;
    for (const f of vFaces[v]) {
      if (!faceAlive[f]) continue;
      for (let e = 0; e < 3; e++) if (tri[3 * f + e] === v) tri[3 * f + e] = u;
      vFaces[u].push(f);
    }
    vFaces[v] = [];
    vFaces[u] = vFaces[u].filter((f) => faceAlive[f]);
    vertAlive[v] = 0;
    alive--;
    pos[3 * u] = x;
    pos[3 * u + 1] = y;
    pos[3 * u + 2] = z;
    for (let k = 0; k < 10; k++) Q[10 * u + k] += Q[10 * v + k];
    stamp[u]++;
    for (const w of ring(u)) {
      stamp[w]++;
      addEdge(Math.min(u, w), Math.max(u, w));
    }
    // edges of the neighbours' other edges keep valid stamps only if both ends unchanged; re-add the ring's edges
    for (const w of ring(u))
      for (const w2 of ring(w)) if (w2 !== u && w < w2) addEdge(w, w2);
  }
  const faces: number[] = [];
  for (let f = 0; f < nf; f++) if (faceAlive[f]) faces.push(tri[3 * f], tri[3 * f + 1], tri[3 * f + 2]);
  return compact({ positions: Float32Array.from(pos), triangles: Uint32Array.from(faces) }).mesh;
}

// ── Inflation ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Inflated surface (same topology): `iterations` Laplacian steps (factor 0.5), rescaled about the centroid to the
 * original area. Sulcal depth per vertex: distance from the original to a smoothed surface (60 Laplacian steps,
 * rescaled to the original volume) along its normal, positive in sulci (FreeSurfer convention for ?h.sulc), mean-centred.
 */
export function inflate(m: Mesh, iterations = 200): { inflated: Float32Array; depth: Float32Array } {
  const nv = vertexCount(m);
  const p = laplacian(m, iterations);
  scaleAbout(p, Math.sqrt(surfaceArea(m) / surfaceArea({ positions: p, triangles: m.triangles })));
  // depth against a smooth version of the surface with the original volume (lies between gyral crowns and fundi)
  const smooth = laplacian(m, 60);
  const scaleV = Math.cbrt(enclosedVolume(m) / enclosedVolume({ positions: smooth, triangles: m.triangles }));
  scaleAbout(smooth, scaleV);
  const n = vertexNormals({ positions: smooth, triangles: m.triangles });
  const depth = new Float32Array(nv);
  let mean = 0;
  for (let v = 0; v < nv; v++) {
    let d = 0;
    for (let k = 0; k < 3; k++) d += (smooth[3 * v + k] - m.positions[3 * v + k]) * n[3 * v + k];
    depth[v] = d;
    mean += d / nv;
  }
  for (let v = 0; v < nv; v++) depth[v] -= mean;
  return { inflated: p, depth };
}

/** Plain Laplacian smoothing (factor 0.5 per iteration; shrinks). */
export function laplacian(m: Mesh, iterations: number): Float32Array {
  const { offsets, list } = vertexNeighbours(m);
  const nv = vertexCount(m);
  let p = Float32Array.from(m.positions);
  let q = new Float32Array(p.length);
  for (let it = 0; it < iterations; it++) {
    for (let v = 0; v < nv; v++) {
      const a = offsets[v], b = offsets[v + 1];
      let sx = 0, sy = 0, sz = 0;
      for (let k = a; k < b; k++) {
        const u = 3 * list[k];
        sx += p[u];
        sy += p[u + 1];
        sz += p[u + 2];
      }
      const n = b - a || 1;
      q[3 * v] = 0.5 * p[3 * v] + 0.5 * (b > a ? sx / n : p[3 * v]);
      q[3 * v + 1] = 0.5 * p[3 * v + 1] + 0.5 * (b > a ? sy / n : p[3 * v + 1]);
      q[3 * v + 2] = 0.5 * p[3 * v + 2] + 0.5 * (b > a ? sz / n : p[3 * v + 2]);
    }
    [p, q] = [q, p];
  }
  return p;
}

/** Scales positions about their centroid. */
function scaleAbout(p: Float32Array, s: number) {
  const nv = p.length / 3;
  const c = [0, 0, 0];
  for (let v = 0; v < nv; v++) for (let k = 0; k < 3; k++) c[k] += p[3 * v + k] / nv;
  for (let v = 0; v < nv; v++) for (let k = 0; k < 3; k++) p[3 * v + k] = c[k] + s * (p[3 * v + k] - c[k]);
}
