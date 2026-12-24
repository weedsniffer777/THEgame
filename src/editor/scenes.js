// Compositions to start from: each jet given in the camera's own frame (at: across and up as shares of half the
// picture, metres off; n: its nose, u: its back; x right, y up, z toward us)
const dogfight = [
  { type: 'f22', n: [-0.92, 0.1, 0.38], u: [0.16, 0.42, 0.89], at: [0.16, 0.4, 86], move: 'up', hard: 0.6, vapour: 0.5, tips: true },
  { type: 'su30', n: [0.86, 0.05, -0.51], u: [-0.06, 0.84, -0.54], at: [-0.12, -0.42, 76], move: 'straight', hard: 0.4, vapour: 0 }];
const cross = [
  { type: 'f22', n: [-0.74, -0.16, 0.65], u: [0.34, 0.6, 0.72], at: [-0.1, 0.4, 43], move: 'up', hard: 0.6, vapour: 0.5, tips: true },
  { type: 'su30', n: [0.93, 0.06, 0.36], u: [0.12, 0.45, -0.88], at: [0.14, -0.36, 42], move: 'up', hard: 0.4, vapour: 0.35, tips: true }];
export const SCENES = [
  { name: 'Over the peaks', map: 'zermatt', tod: 18.1, y: 1500, cam: [45, 5, 0], fov: 14, studio: 1, jets: dogfight },
  { name: 'Open sky', map: 'zermatt', tod: 18.1, y: 2600, cam: [45, 27, 0], fov: 14, studio: 1, jets: dogfight },
  { name: 'Crossing at noon', map: 'zermatt', tod: 12, y: 2400, cam: [255, -6, 10], fov: 30, studio: 0.3, jets: cross },
  { name: 'In your face', map: 'jungfrau', tod: 12, y: 3300, cam: [330, -14, -14], fov: 46, studio: 0.3, jets: [
    { type: 'f22', n: [0.62, -0.22, 0.75], u: [0.02, 0.93, 0.36], at: [0.06, -0.26, 19], move: 'up', hard: 0.6, vapour: 0.6, tips: true },
    { type: 'su30', n: [0.68, -0.14, 0.72], u: [-0.62, 0.42, 0.66], at: [-0.16, 0.42, 31], move: 'left', hard: 0.6, vapour: 0.4, tips: true, special: 'long' }] },
];
