// All gameplay tunables live here. Values are initial guesses meant to be tuned by play-testing.

export const SIM = {
  /** Fixed simulation rate (Hz). */
  hz: 60,
  /** Longest real frame delta that is fed into the accumulator (s). */
  maxFrameDelta: 0.25,
  /** Max fixed steps run for one rendered frame. */
  maxStepsPerFrame: 5,
};

export const CUBE = {
  size: 1,
  rollDuration: 0.3,
  yawDuration: 0.2,
  /** Gravity used when the cube has no support (units/s^2). */
  fallGravity: 28,
  maxFallSpeed: 22,
  /** Angular samples used to check the swept path of a roll/yaw. */
  sweepSamples: 9,
  /** Shrink applied to the cube box for path checks so touching surfaces do not count as hits. */
  sweepShrink: 0.04,
  /** Keep rolling while an arrow key stays held. */
  holdToRepeat: true,
};

export const PLAYER = {
  radius: 0.26,
  height: 0.9,
  moveSpeed: 5.4,
  groundAccel: 55,
  airAccel: 26,
  gravity: 30,
  maxFallSpeed: 25,
  jumpVelocity: 9.2,
  coyoteTime: 0.1,
  jumpBuffer: 0.1,
  /** Contact normals with y above this count as ground (generous landing). */
  groundNormalY: 0.55,
  /** Extra distance probed downward to stay glued to ground. */
  groundSnap: 0.12,
  /** 0..1 share of the platform/cube velocity inherited when jumping. */
  platformVelocityInherit: 0.8,
  /** Limit on a single collision sub-step move (fraction of radius). */
  substepFraction: 0.45,
  maxSubsteps: 6,
  collisionIterations: 4,
};

export const FACES = {
  jump: { velocityMul: 1.55, launchSpeed: 4.2 },
  boost: { beltSpeed: 4.2 },
  ice: { accel: 4.5, windDecay: 1.0 },
  magnet: { gravity: 55, groundNormalY: 0.15 },
  wind: { speed: 4.0, accel: 10 },
  /** How fast external (wind/launch) velocity bleeds away while grounded on ordinary faces. */
  externalGroundDecay: 18,
};

export const CAMERA = {
  fov: 38,
  offset: [-1.6, 10.5, 11.5] as [number, number, number],
  lookAhead: [2.2, 0, -0.6] as [number, number, number],
  /** Weight of the cube position in the camera focus (0 = player only). */
  cubeWeight: 0.35,
  follow: 5.5,
  shakeAmount: 0.06,
};

export const RENDER = {
  maxDpr: 1.5,
  lowQualityDpr: 1,
  shadowMapSize: 1024,
};

export const GAME = {
  killY: -6,
  respawnDelay: 0.45,
};
