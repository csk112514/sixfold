// Typed face-effect data. Index = local face index (same order as FACE_NORMALS / BoxGeometry groups).
import { FACE_NORMALS, Vec3i } from './orientation';

export type FaceKind = 'normal' | 'jump' | 'boost' | 'ice' | 'magnet' | 'wind';

export interface FaceEffect {
  kind: FaceKind;
  label: string;
  hint: string;
  color: string;
  /** Local-space arrow on the face, perpendicular to its normal (directional faces only). */
  localArrow: Vec3i | null;
}

export const FACE_INFO: Record<FaceKind, Omit<FaceEffect, 'localArrow'>> = {
  normal: { kind: 'normal', label: '일반', hint: '안정적인 발판', color: '#e6e2d8' },
  jump: { kind: 'jump', label: '도약', hint: '화살표 방향으로 높이 도약', color: '#4cd964' },
  boost: { kind: 'boost', label: '가속', hint: '컨베이어처럼 화살표 방향으로 운반', color: '#ff8a1f' },
  ice: { kind: 'ice', label: '얼음', hint: '미끄러워 관성이 유지됨', color: '#8fe3ff' },
  magnet: { kind: 'magnet', label: '자석', hint: '표면에 달라붙음, 점프로 해제', color: '#e2457d' },
  wind: { kind: 'wind', label: '바람', hint: '화살표 방향으로 점점 밀어냄', color: '#b9a4ff' },
};

function face(kind: FaceKind, localArrow: Vec3i | null): FaceEffect {
  return { ...FACE_INFO[kind], localArrow };
}

export const CUBE_FACES: readonly FaceEffect[] = [
  face('boost', [0, 1, 0]), // +X
  face('wind', [0, 0, 1]), // -X
  face('normal', null), // +Y
  face('ice', null), // -Y
  face('jump', [1, 0, 0]), // +Z
  face('magnet', null), // -Z
];

// Sanity: arrows must lie in their face plane.
for (let i = 0; i < 6; i++) {
  const a = CUBE_FACES[i].localArrow;
  if (!a) continue;
  const n = FACE_NORMALS[i];
  if (a[0] * n[0] + a[1] * n[1] + a[2] * n[2] !== 0) throw new Error(`face ${i} arrow not in plane`);
}

export function faceIndexOfKind(kind: FaceKind): number {
  return CUBE_FACES.findIndex((f) => f.kind === kind);
}
