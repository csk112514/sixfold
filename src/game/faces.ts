// 큐브 면 효과. 인덱스 = 로컬 면 번호 (FACE_NORMALS / BoxGeometry 그룹 순서).
// 일반 면 말고 다섯 면은 대놓고 해롭지는 않지만, 상황에 따라 방해가 되는 효과다.
import { FACE_NORMALS, Vec3i } from './orientation';

export type FaceKind = 'normal' | 'gravity' | 'wind' | 'float' | 'bounce' | 'speed';

export interface FaceEffect {
  kind: FaceKind;
  label: string;
  color: string;
  /** 면 위의 화살표 (로컬 좌표, 면에 평행). 방향이 있는 면만. */
  localArrow: Vec3i | null;
}

export const FACE_INFO: Record<FaceKind, Omit<FaceEffect, 'localArrow'>> = {
  normal: { kind: 'normal', label: 'Normal', color: '#e6e2d8' },
  gravity: { kind: 'gravity', label: 'Gravity', color: '#ff6b9a' },
  wind: { kind: 'wind', label: 'Wind', color: '#b9a4ff' },
  float: { kind: 'float', label: 'Float', color: '#ff8a1f' },
  bounce: { kind: 'bounce', label: 'Bounce', color: '#7bd84c' },
  speed: { kind: 'speed', label: 'Speed', color: '#ffd23f' },
};

function face(kind: FaceKind, localArrow: Vec3i | null): FaceEffect {
  return { ...FACE_INFO[kind], localArrow };
}

export const CUBE_FACES: readonly FaceEffect[] = [
  face('float', null), // +X
  face('wind', [0, 0, 1]), // -X
  face('normal', null), // +Y
  face('gravity', null), // -Y
  face('bounce', null), // +Z
  face('speed', null), // -Z
];

for (let i = 0; i < 6; i++) {
  const a = CUBE_FACES[i].localArrow;
  if (!a) continue;
  const n = FACE_NORMALS[i];
  if (a[0] * n[0] + a[1] * n[1] + a[2] * n[2] !== 0) throw new Error(`face ${i} arrow not in plane`);
}

export function faceIndexOfKind(kind: FaceKind): number {
  return CUBE_FACES.findIndex((f) => f.kind === kind);
}
