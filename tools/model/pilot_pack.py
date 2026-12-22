# The seated pilot for our jets' cockpits, taken from "MIG-21 Fishbed - cold war era fighter - free" by NETRUNNER_pl
# (CC-BY 4.0): its node 'pilot.001_20' (five plain-coloured meshes, ~450 vertices), baked to world space, turned so it
# faces +Z with +Y up, origin where its back meets the cushion; written to originals/models/pilot.json.
#   python3 tools/model/pilot_pack.py <mig-21 .glb>
import json, struct, sys
import numpy as np

b = open(sys.argv[1], 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; d = json.loads(b[20:20 + n]); binc = b[20 + n + 8:]
nodes = d['nodes']; parent = {c: i for i, x in enumerate(nodes) for c in x.get('children', [])}
def local(x):
  if 'matrix' in x: return np.array(x['matrix']).reshape(4, 4).T
  M = np.eye(4); t = x.get('translation', [0, 0, 0]); qx, qy, qz, qw = x.get('rotation', [0, 0, 0, 1]); s = x.get('scale', [1, 1, 1])
  R = np.array([[1-2*(qy*qy+qz*qz), 2*(qx*qy-qz*qw), 2*(qx*qz+qy*qw)], [2*(qx*qy+qz*qw), 1-2*(qx*qx+qz*qz), 2*(qy*qz-qx*qw)], [2*(qx*qz-qy*qw), 2*(qy*qz+qx*qw), 1-2*(qx*qx+qy*qy)]])
  M[:3, :3] = R * np.array(s); M[:3, 3] = t; return M
# (the source's whole jet is shown banked: its 'MIG-21 master' node rolls it 30 deg about its length. Baked in the jet's
# own level frame: that node's turn dropped, its scale kept)
def level(x):
  M = local(x)
  if x.get('name', '').startswith('MIG-21 master'): M[:3, :3] = np.diag(np.linalg.norm(M[:3, :3], axis=0))
  return M
def world(i):
  M = level(nodes[i])
  while i in parent: i = parent[i]; M = level(nodes[i]) @ M
  return M
def acc(ai):
  a = d['accessors'][ai]; bv = d['bufferViews'][a['bufferView']]
  comp = {5126: 'f4', 5123: 'u2', 5125: 'u4', 5121: 'u1'}[a['componentType']]; nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
  st = bv.get('byteStride', 0); o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
  if st and st != nc * np.dtype(comp).itemsize: arr = np.array([np.frombuffer(binc, comp, nc, o + k * st) for k in range(a['count'])])
  else: arr = np.frombuffer(binc, comp, a['count'] * nc, o).reshape(a['count'], nc)
  return arr.astype(np.float64) if comp == 'f4' else arr.astype(np.int64)
def under(i):
  while i in parent:
    i = parent[i]
    if nodes[i].get('name') == 'pilot.001_20': return True
  return False
rot = lambda P: np.c_[P[:, 2], P[:, 1], -P[:, 0]]   # (it faced -X)
parts = []
for i, x in enumerate(nodes):
  if 'mesh' not in x or not under(i): continue
  W = world(i)
  for p in d['meshes'][x['mesh']]['primitives']:
    P = acc(p['attributes']['POSITION']); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
    N = acc(p['attributes']['NORMAL']) @ np.linalg.inv(W[:3, :3]); N /= np.linalg.norm(N, axis=1, keepdims=True)
    I = acc(p['indices']).ravel()
    if np.linalg.det(W[:3, :3]) < 0: I = I.reshape(-1, 3)[:, [0, 2, 1]].ravel()
    m = d['materials'][p['material']]['pbrMetallicRoughness']
    parts.append((d['materials'][p['material']]['name'], m['baseColorFactor'][:3], m.get('roughnessFactor', 1), rot(P), rot(N), I))
A = np.vstack([q[3] for q in parts]); y0 = A[:, 1].min()
head = np.vstack([q[3] for q in parts if q[0].startswith('skin')]).mean(0); feet = A[A[:, 1] < y0 + 0.15].mean(0)
print('head', head.round(3), 'feet', feet.round(3))
# (origin at its seat point, where its back meets the cushion: the bottom of its seat (the lowest point aft of its
# knees) and the back of its hips there; x on its head)
sit = A[A[:, 2] < A[:, 2].min() + 0.3]; ys = sit[:, 1].min(); zs = A[A[:, 1] < ys + 0.12][:, 2].min()
o = np.array([head[0], ys, zs]); print('seat point', o.round(3), 'helmet top', round(A[:, 1].max() - ys, 3))
out = [{'name': nm, 'col': [round(c, 4) for c in col], 'rough': round(r, 3), 'pos': [round(v, 4) for v in (P - o).ravel()], 'nrm': [round(v, 3) for v in N.ravel()], 'idx': [int(k) for k in I]} for nm, col, r, P, N, I in parts]
json.dump({'note': 'pilot from "MIG-21 Fishbed - cold war era fighter - free" by NETRUNNER_pl (CC-BY 4.0); metres, +Z forward, +Y up, origin where its back meets the cushion', 'parts': out}, open('originals/models/pilot.json', 'w'), separators=(',', ':'))
