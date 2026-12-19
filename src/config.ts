// 모든 조정값. 플레이 테스트로 맞춘 값이며 여기만 바꾸면 된다.

export const SIM = {
  hz: 60,
  maxFrameDelta: 0.25,
  maxStepsPerFrame: 5,
};

export const TRACK = {
  /** 전체 레인 수 (가운데 0, 좌우로 대칭). 이 안에서 폭 3칸짜리 길이 좌우로 휜다. */
  lanes: 7,
  /** 길 폭 (칸). */
  roadWidth: 3,
  /** 시작 구간: 구멍과 위험 없이 곧은 길. */
  warmupRows: 6,
  /** 렌더링/생성을 위해 앞쪽으로 미리 만들어 두는 줄 수. */
  aheadRows: 40,
  /** 이 줄 수에 걸쳐 난이도가 0에서 1로 오른다. */
  difficultyRows: 260,
  /** 길이 한 칸 옆으로 휠 확률 (줄마다). */
  bendChance: 0.22,
  /** 길 안의 구멍 확률 (시작 → 최대). */
  holeStart: 0.12,
  holeMax: 0.4,
  /** 반드시 지나는 경로가 옆 칸으로 옮길 확률 (시작 → 최대). 옮기면 원래 칸 앞은 구멍. */
  turnStart: 0.25,
  turnMax: 0.55,
};

export const CUBE = {
  /** 큐브 한 변 = 타일 한 칸. */
  size: 3,
  /** 앞으로 구르는 데 걸리는 시간 (시작 → 최소). */
  rollStart: 0.34,
  rollMin: 0.22,
  /** 옆으로 구르기 / 제자리 돌리기 시간. */
  sideRoll: 0.24,
  yaw: 0.18,
  /** 한 번 구른 뒤 다음 자동 전진까지 기다리는 시간 (시작 → 최소). */
  waitStart: 0.95,
  waitMin: 0.3,
  /** 용암으로 떨어질 때 가속도. */
  fallGravity: 22,
};

export const PLAYER = {
  radius: 0.26,
  height: 0.9,
  moveSpeed: 5.0,
  groundAccel: 50,
  airAccel: 24,
  gravity: 30,
  maxFallSpeed: 25,
  jumpVelocity: 9.0,
  coyoteTime: 0.1,
  jumpBuffer: 0.12,
  /** 가장자리 판정: 캐릭터 중심이 면 밖으로 이만큼 나가면 떨어진다. */
  edgeMargin: 0.02,
};

export const FACES = {
  ice: { accel: 5.5, carrySpeed: 1.8, maxEntrySpeed: 3.2 },
  wind: { speed: 2.2, accel: 9 },
  belt: { speed: 2.2 },
  /** 통통: 착지하면 저절로 다시 튀어 오른다. 점프도 더 높다. */
  bounce: { velocity: 5, jumpMul: 1.2, jumpBelow: 0.45 },
  /** 질주: 훨씬 빨리 달린다. */
  speed: { speedMul: 1.75 },
};

export const HAZARDS = {
  /** 불덩이: 표시 후 떨어지기까지 시간 (시작 → 최소), 맞는 반경. */
  fireballDelayStart: 1.25,
  fireballDelayMin: 0.8,
  fireballRadius: 0.62,
  /** 불덩이 사이 간격 (시작 → 최소). 0번 줄부터 이 줄까지는 안 나옴. */
  fireballFromRow: 8,
  fireballGapStart: 3.0,
  fireballGapMin: 1.1,
  /** 불길: 경고 시간, 속도, 높이. */
  flameFromRow: 22,
  flameWarn: 0.85,
  flameSpeed: 4.2,
  flameHeight: 0.3,
  flameGapStart: 7,
  flameGapMin: 3.2,
  /** 보석: 나오는 간격과 사라지기까지 시간. */
  gemGap: 2.8,
  gemLife: 4.5,
  gemRadius: 0.45,
};

export const SCORE = {
  perRow: 1,
  perGem: 10,
};

export const CAMERA = {
  fov: 48,
  offset: [0, 13.5, 10] as [number, number, number],
  look: [0, 0.5, -6.5] as [number, number, number],
  follow: 6,
  shakeAmount: 0.08,
};

export const RENDER = {
  maxDpr: 1.5,
  lowQualityDpr: 1,
  shadowMapSize: 1024,
  lavaY: -1.4,
};
