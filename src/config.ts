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
  size: 4,
  /** 앞으로 / 옆으로 구르기, 제자리 돌리기 시간. */
  roll: 0.45,
  sideRoll: 0.45,
  yaw: 0.18,
  /** 용암으로 떨어질 때 가속도. */
  fallGravity: 22,
};

/** 뒤에서부터 길이 용암에 가라앉는다 (줄/초). 큐브가 선 칸이 가라앉으면 끝. */
export const COLLAPSE = {
  startRow: -4,
  speedStart: 0.3,
  speedMax: 0.7,
  /** 큐브보다 이만큼 넘게 뒤처지지는 않는다 (멀리 달아나도 압박 유지). */
  maxLead: 7,
  /** 큐브가 선 줄 + 이 값까지 가라앉으면 큐브도 빠진다. */
  sinkAt: 0.7,
};

export const PLAYER = {
  radius: 0.26,
  height: 0.9,
  moveSpeed: 6.5,
  groundAccel: 65,
  airAccel: 50,
  /** 점프 중 중력 (탱탱볼처럼 높이 튀고 빨리 떨어진다). */
  gravity: 32,
  /** 점프가 아닐 때(헛디딤, 통통 자동 튀기) 중력. */
  baseGravity: 24,
  /** 점프 버튼을 누르고 있으면 꼭대기 근처(|속도| < hangBand)에서 중력이 hangMul배. */
  hangBand: 3,
  hangMul: 0.55,
  maxFallSpeed: 32,
  jumpVelocity: 16,
  coyoteTime: 0.1,
  jumpBuffer: 0.12,
  /** 서 있는 표면이 이만큼 안쪽으로 꺼지는 것까지는 붙어서 따라간다. */
  groundSnap: 0.35,
};

export const FACES = {
  ice: { accel: 3.2, maxEntrySpeed: 4 },
  wind: { speed: 3.6, accel: 12 },
  belt: { speed: 3.4 },
  /** 통통: 착지하면 저절로 다시 튀어 오른다. 점프도 더 높다. */
  bounce: { velocity: 8, jumpMul: 1.3, jumpBelow: 0.6 },
  /** 질주: 훨씬 빨리 달린다. */
  speed: { speedMul: 2 },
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
  offset: [0, 15.5, 13] as [number, number, number],
  look: [0, 0.5, -5.5] as [number, number, number],
  follow: 6,
  shakeAmount: 0.08,
};

export const RENDER = {
  maxDpr: 1.5,
  lowQualityDpr: 1,
  shadowMapSize: 1024,
  lavaY: -1.4,
};
