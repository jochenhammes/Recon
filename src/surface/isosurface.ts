/**
 * Isosurface of a scalar volume by "surface nets" (Gibson 1998; naive dual contouring): one vertex per grid cell
 * that the surface crosses, placed at the mean of the edge crossings, and one quad per crossed grid edge
 * connecting the four cells around it. Unlike marching cubes it needs no case tables, gives well-shaped faces
 * (good for smoothing and decimation) and – on a smoothed field – a closed surface. Values outside the grid count
 * as outside, so the surface is always closed.
 *
 * Output: triangles counter-clockwise seen from outside (outside = value ≤ iso), positions in the volume's world
 * coordinates.
 */
import { type VolumeGeometry, voxelToWorld } from "../core/geometry";
import type { Mesh } from "./mesh";

export function surfaceNets(field: ArrayLike<number>, dims: [number, number, number], iso: number, geometry?: VolumeGeometry): Mesh {
  const [nx, ny, nz] = dims;
  // cells of the grid padded by one voxel on each side: cell (i, j, k) spans voxels i−1 … i (padded indices)
  const cx = nx + 1, cy = ny + 1, cz = nz + 1;
  const val = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? iso - 1 : field[i + nx * (j + ny * k)]);
  const cellVertex = new Int32Array(cx * cy * cz).fill(-1);
  const pos: number[] = [];
  const corner = new Float64Array(8);
  // edges of the unit cube as corner pairs; corner c = (c & 1, c >> 1 & 1, c >> 2 & 1)
  const EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = val(i - 1 + (c & 1), j - 1 + ((c >> 1) & 1), k - 1 + ((c >> 2) & 1));
          corner[c] = v;
          if (v > iso) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (let e = 0; e < 24; e += 2) {
          const a = EDGES[e], b = EDGES[e + 1];
          const ia = (mask >> a) & 1, ib = (mask >> b) & 1;
          if (ia === ib) continue;
          const t = (iso - corner[a]) / (corner[b] - corner[a]);
          sx += (a & 1) + t * ((b & 1) - (a & 1));
          sy += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
          sz += ((a >> 2) & 1) + t * (((b >> 2) & 1) - ((a >> 2) & 1));
          n++;
        }
        cellVertex[i + cx * (j + cy * k)] = pos.length / 3;
        pos.push(i - 1 + sx / n, j - 1 + sy / n, k - 1 + sz / n);
      }
  const tris: number[] = [];
  const cell = (i: number, j: number, k: number) => cellVertex[i + cx * (j + cy * k)];
  // grid edge from voxel (i, j, k) to its +axis neighbour; the four cells around it share that edge
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const [p, q, r, s] = flip ? [a, d, c, b] : [a, b, c, d];
    // split along the shorter diagonal
    const d02 = dist2(pos, p, r), d13 = dist2(pos, q, s);
    if (d02 <= d13) tris.push(p, q, r, p, r, s);
    else tris.push(p, q, s, q, r, s);
  };
  for (let k = -1; k < nz; k++)
    for (let j = -1; j < ny; j++)
      for (let i = -1; i < nx; i++) {
        const v0 = val(i, j, k) > iso;
        // cell c spans voxels c−1 … c, so the cells around the edge (i,j,k)→(i+1,j,k) are x = i+1, y ∈ {j, j+1}, z ∈ {k, k+1}
        if (j >= 0 && k >= 0) {
          const v1 = val(i + 1, j, k) > iso;
          if (v0 !== v1) quad(cell(i + 1, j, k), cell(i + 1, j + 1, k), cell(i + 1, j + 1, k + 1), cell(i + 1, j, k + 1), !v0);
        }
        if (i >= 0 && k >= 0) {
          const v1 = val(i, j + 1, k) > iso;
          if (v0 !== v1) quad(cell(i, j + 1, k), cell(i, j + 1, k + 1), cell(i + 1, j + 1, k + 1), cell(i + 1, j + 1, k), !v0);
        }
        if (i >= 0 && j >= 0) {
          const v1 = val(i, j, k + 1) > iso;
          if (v0 !== v1) quad(cell(i, j, k + 1), cell(i + 1, j, k + 1), cell(i + 1, j + 1, k + 1), cell(i, j + 1, k + 1), !v0);
        }
      }
  const positions = new Float32Array(pos.length);
  for (let v = 0; v < pos.length; v += 3) {
    const w = geometry ? voxelToWorld(geometry, pos[v], pos[v + 1], pos[v + 2]) : [pos[v], pos[v + 1], pos[v + 2]];
    positions[v] = w[0];
    positions[v + 1] = w[1];
    positions[v + 2] = w[2];
  }
  const mesh = { positions, triangles: Uint32Array.from(tris) };
  // the winding above assumes a right-handed index space; a left-handed geometry (det < 0) mirrors it
  if (geometry && handedness(geometry) < 0) flipTriangles(mesh.triangles);
  return mesh;
}

const dist2 = (p: number[], a: number, b: number) => (p[3 * a] - p[3 * b]) ** 2 + (p[3 * a + 1] - p[3 * b + 1]) ** 2 + (p[3 * a + 2] - p[3 * b + 2]) ** 2;

function handedness(g: VolumeGeometry): number {
  const [a, b, c] = g.axes;
  return a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
}

export function flipTriangles(t: Uint32Array) {
  for (let f = 0; f < t.length; f += 3) {
    const x = t[f + 1];
    t[f + 1] = t[f + 2];
    t[f + 2] = x;
  }
}
