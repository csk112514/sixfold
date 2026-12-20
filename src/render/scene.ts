// 시뮬레이션을 그리는 Three.js 화면. 공유 지오메트리/재질, 타일은 InstancedMesh 하나,
// 고정 스텝 사이 자세는 보간한다. 만든 GPU 자원은 이 클래스가 갖고 있다가 버린다.
import {
  AmbientLight, BoxGeometry, CapsuleGeometry, CircleGeometry, Color, DirectionalLight,
  EdgesGeometry, Fog, Group, HemisphereLight, InstancedMesh, LineBasicMaterial, LineSegments, Material, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, Object3D, OctahedronGeometry, PCFShadowMap, PerspectiveCamera,
  PlaneGeometry, Quaternion, RingGeometry, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer,
} from 'three';
import { CAMERA, CUBE, HAZARDS, RENDER, TRACK } from '../config';
import type { Runner } from '../game/runner';
import { CENTER_LANE, laneX, rowZ } from '../game/track';
import { Effects } from './effects';
import { FACE_INFO, type FaceKind } from '../game/faces';
import { applyAtlasUVs, makeFaceAtlas } from './textures';

const S = CUBE.size;
const BEHIND_ROWS = 6;
const TILE_DEPTH = 7;
const MAX_TILES = (BEHIND_ROWS + TRACK.aheadRows + 1) * TRACK.lanes;
const MAX_FIRE = 8;
const MAX_GEMS = 3;
const STREAKS = 9;

function lavaMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: { value: 0 }, fogColor: { value: new Color(0x2a0d08) }, center: { value: new Vector3() } },
    vertexShader: `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float time; uniform vec3 fogColor; uniform vec3 center;
      varying vec3 vW;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        vec2 p = vW.xz * 0.18;
        float n = noise(p + vec2(time * 0.05, time * 0.08)) * 0.6 + noise(p * 2.3 - vec2(time * 0.11, 0.0)) * 0.4;
        float cracks = smoothstep(0.42, 0.5, n) * (1.0 - smoothstep(0.5, 0.62, n));
        vec3 hot = vec3(1.0, 0.32, 0.03);
        vec3 deep = vec3(0.3, 0.015, 0.004);
        vec3 crust = vec3(0.04, 0.01, 0.008);
        vec3 col = mix(deep, hot, smoothstep(0.35, 0.75, n));
        col = mix(col, crust, smoothstep(0.62, 0.8, n));
        col += vec3(1.0, 0.6, 0.1) * cracks * 0.6;
        float d = length(vW.xz - center.xz);
        col = mix(col, fogColor, smoothstep(38.0, 105.0, d));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

function tileMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color: 0x5b5560 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vL;\nvarying vec3 vN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = position;\nvN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vL;\nvarying vec3 vN;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float top = step(0.5, vN.y);
          vec2 e = abs(vL.xz) / ${(S * 0.48).toFixed(3)};
          float rim = smoothstep(0.86, 0.97, max(e.x, e.y));
          diffuseColor.rgb *= mix(0.55, 1.15, top);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.28, 0.3), rim * top);
          // 아래쪽은 용암 빛으로 달아오른다
          float glow = smoothstep(-0.6, -2.2, vL.y + ${(TILE_DEPTH / 2).toFixed(2)} - ${TILE_DEPTH.toFixed(2)} * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.35, 0.08), glow * (1.0 - top) * 0.8);
        }`,
      );
  };
  return m;
}

export class GameView {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly effects: Effects;
  private readonly sun: DirectionalLight;
  private readonly lava: Mesh;
  private readonly lavaMat: ShaderMaterial;
  private readonly tiles: InstancedMesh;
  private readonly cubeMesh: Mesh;
  private readonly player: Group;
  private readonly blob: Group;
  private readonly playerMat: MeshLambertMaterial;
  private readonly blobFill: MeshBasicMaterial;
  private readonly blobEdge: MeshBasicMaterial;
  private readonly dropLine: Mesh;
  private readonly dropMat: MeshBasicMaterial;
  private readonly streakMat: MeshBasicMaterial;
  private readonly streaks: Mesh[] = [];
  private readonly streakSeed: { off: number; side: number; up: number }[] = [];
  private readonly kindColor = new Color();
  private readonly baseColor = new Color(0xf5f7ff);
  private auraKind: FaceKind = 'normal';
  private auraTimer = 0;
  private wasGrounded = true;
  private squash = 0;
  private readonly fireMarks: Mesh[] = [];
  private readonly fireBalls: Mesh[] = [];
  private readonly flameWall: Mesh;
  private readonly flameWarn: Mesh;
  private readonly gemMeshes: Mesh[] = [];
  private readonly mats: Material[] = [];

  private world: Runner | null = null;
  private readonly focus = new Vector3();
  private readonly camPos = new Vector3();
  private readonly ipos = new Vector3();
  private readonly iquat = new Quaternion();
  private readonly tmp = new Vector3();
  private readonly dummy = new Object3D();
  private shake = 0;
  shakeEnabled = true;
  private time = 0;
  private emberTimer = 0;
  private lowQuality = false;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setClearColor(0x2a0d08);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.tabIndex = -1;

    this.camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 240);
    this.scene.fog = new Fog(0x2a0d08, 42, 110);
    this.scene.add(new HemisphereLight(0xffd2b0, 0x7a1d08, 1.6));
    this.scene.add(new AmbientLight(0xff9966, 0.35));
    this.sun = new DirectionalLight(0xfff0dd, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(RENDER.shadowMapSize, RENDER.shadowMapSize);
    const sc = this.sun.shadow.camera;
    sc.left = -18; sc.right = 18; sc.top = 18; sc.bottom = -18; sc.near = 1; sc.far = 60;
    this.sun.shadow.bias = -0.0008;
    this.scene.add(this.sun, this.sun.target);

    // 용암
    this.lavaMat = lavaMaterial();
    this.lava = new Mesh(new PlaneGeometry(400, 400), this.lavaMat);
    this.lava.rotation.x = -Math.PI / 2;
    this.lava.position.y = RENDER.lavaY;
    this.scene.add(this.lava);

    // 타일
    const tileMat = tileMaterial();
    this.mats.push(tileMat);
    this.tiles = new InstancedMesh(new BoxGeometry(S * 0.96, TILE_DEPTH, S * 0.96), tileMat, MAX_TILES);
    this.tiles.receiveShadow = true;
    this.tiles.frustumCulled = false;
    this.tiles.count = 0;
    this.scene.add(this.tiles);

    // 큐브
    const cubeGeo = new BoxGeometry(S, S, S);
    applyAtlasUVs(cubeGeo);
    const cubeMat = new MeshLambertMaterial({ map: makeFaceAtlas() });
    this.mats.push(cubeMat);
    this.cubeMesh = new Mesh(cubeGeo, cubeMat);
    this.cubeMesh.castShadow = true;
    this.cubeMesh.receiveShadow = true;
    const outline = new LineSegments(new EdgesGeometry(new BoxGeometry(S * 1.004, S * 1.004, S * 1.004)), new LineBasicMaterial({ color: 0x14080a }));
    this.cubeMesh.add(outline);
    this.scene.add(this.cubeMesh);

    // 캐릭터
    this.player = new Group();
    const pm = new MeshLambertMaterial({ color: 0xf5f7ff });
    this.playerMat = pm;
    const vm = new MeshBasicMaterial({ color: 0x1f2a44 });
    this.mats.push(pm, vm);
    const body = new Mesh(new CapsuleGeometry(0.26, 0.38, 4, 12), pm);
    body.position.y = 0.45;
    body.castShadow = true;
    const visor = new Mesh(new BoxGeometry(0.34, 0.12, 0.12), vm);
    visor.position.set(0, 0.62, 0.21);
    this.player.add(body, visor);
    this.scene.add(this.player);
    // 발밑 위치 표시: 반투명 원 + 테두리. 공중에 떠 있어도 큐브 윗면에 계속 보인다.
    // 어떤 면 색 위에서도 보이게: 흰 원 + 흰 테두리 + 바깥 어두운 테두리
    const fill = this.blobFill = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const edge = this.blobEdge = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
    const dark = new MeshBasicMaterial({ color: 0x14080a, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
    this.mats.push(fill, edge, dark);
    this.blob = new Group();
    const disc = new Mesh(new CircleGeometry(0.55, 32), fill);
    const ring = new Mesh(new RingGeometry(0.47, 0.57, 36), edge);
    const outer = new Mesh(new RingGeometry(0.57, 0.62, 36), dark);
    disc.rotation.x = ring.rotation.x = outer.rotation.x = -Math.PI / 2;
    disc.renderOrder = 1;
    ring.renderOrder = outer.renderOrder = 2;
    this.blob.add(disc, ring, outer);
    this.scene.add(this.blob);
    // 큐브 밖일 때 캐릭터와 바닥 표시를 잇는 가는 빨간 선
    const lineMat = new MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.5, depthWrite: false });
    this.mats.push(lineMat);
    this.dropMat = lineMat;
    this.dropLine = new Mesh(new BoxGeometry(1, 1, 1), lineMat);
    this.dropLine.visible = false;
    this.scene.add(this.dropLine);

    // 면 효과 이펙트용 가는 선 (바람 줄기, 속도 잔상, 벨트 흐름)
    this.streakMat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
    this.mats.push(this.streakMat);
    const streakGeo = new BoxGeometry(1, 1, 1);
    for (let i = 0; i < STREAKS; i++) {
      const m = new Mesh(streakGeo, this.streakMat);
      m.visible = false;
      m.renderOrder = 3;
      this.streaks.push(m);
      this.streakSeed.push({ off: i / STREAKS, side: ((i * 7) % STREAKS) / (STREAKS - 1) * 2 - 1, up: ((i * 4) % STREAKS) / (STREAKS - 1) });
      this.scene.add(m);
    }

    // 불덩이: 바닥 표시(고리) + 떨어지는 공
    const ringGeo = new RingGeometry(0.75, 1, 28);
    const ballGeo = new SphereGeometry(0.38, 14, 10);
    const ringMat = new MeshBasicMaterial({ color: 0xff3a1a, transparent: true, opacity: 0.85, depthWrite: false });
    const ballMat = new MeshBasicMaterial({ color: 0xffa02a });
    this.mats.push(ringMat, ballMat);
    for (let i = 0; i < MAX_FIRE; i++) {
      const ring = new Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 2;
      ring.visible = false;
      const ball = new Mesh(ballGeo, ballMat);
      ball.visible = false;
      this.fireMarks.push(ring);
      this.fireBalls.push(ball);
      this.scene.add(ring, ball);
    }

    // 불길: 경고 띠 + 벽
    const wallMat = new MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.9 });
    const warnMat = new MeshBasicMaterial({ color: 0xff3a1a, transparent: true, opacity: 0.6, depthWrite: false });
    this.mats.push(wallMat, warnMat);
    this.flameWall = new Mesh(new BoxGeometry(1, 1, 1), wallMat);
    this.flameWall.visible = false;
    this.flameWarn = new Mesh(new BoxGeometry(1, 1, 1), warnMat);
    this.flameWarn.visible = false;
    this.scene.add(this.flameWall, this.flameWarn);

    // 보석
    const gemGeo = new OctahedronGeometry(0.28);
    const gemMat = new MeshLambertMaterial({ color: 0x7ff3ff, emissive: 0x1d6c7a });
    this.mats.push(gemMat);
    for (let i = 0; i < MAX_GEMS; i++) {
      const g = new Mesh(gemGeo, gemMat);
      g.visible = false;
      g.castShadow = true;
      this.gemMeshes.push(g);
      this.scene.add(g);
    }

    this.effects = new Effects(this.scene);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  setLowQuality(low: boolean): void {
    this.lowQuality = low;
    this.renderer.shadowMap.enabled = !low;
    this.sun.castShadow = !low;
    this.scene.traverse((o) => {
      const m = (o as Mesh).material as Material | Material[] | undefined;
      if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => (mm.needsUpdate = true));
    });
    this.resize();
  }

  resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.lowQuality ? RENDER.lowQualityDpr : RENDER.maxDpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = this.camera.aspect < 1.2 ? CAMERA.fov * Math.min(1.5, 1.2 / this.camera.aspect) : CAMERA.fov;
    this.camera.updateProjectionMatrix();
  }

  setWorld(world: Runner): void {
    this.world = world;
    this.effects.clear();
    this.updateTiles();
    this.snapCamera();
  }

  addShake(a: number): void {
    if (this.shakeEnabled) this.shake = Math.min(0.5, this.shake + a);
  }

  /** 월드 XZ 방향이 화면에서 가리키는 각도 (0 = 위, 시계 방향). */
  screenAngleOf(dx: number, dz: number): number {
    const p0 = this.tmp.copy(this.focus).project(this.camera);
    const x0 = p0.x, y0 = p0.y;
    const p1 = this.tmp.set(this.focus.x + dx, this.focus.y, this.focus.z + dz).project(this.camera);
    return Math.atan2(p1.x - x0, p1.y - y0);
  }

  /** 타일 배치. 가라앉는 줄은 흔들리다가 용암 속으로 내려간다. */
  private updateTiles(): void {
    const w = this.world;
    if (!w) return;
    const row = w.cube.row;
    const col = w.collapse;
    let n = 0;
    for (let r = Math.max(0, row - BEHIND_ROWS, Math.floor(col) - 1); r <= row + TRACK.aheadRows; r++) {
      const sink = Math.max(0, col - r) * 3.2;
      if (sink > TILE_DEPTH + 2) continue;
      const shake = col > r - 1.2 && sink === 0 ? 0.05 : 0;
      for (let l = 0; l < TRACK.lanes; l++) {
        if (!w.track.isSolid(r, l)) continue;
        const jx = shake ? (Math.sin(this.time * 47 + l * 3 + r) * shake) : 0;
        const jz = shake ? (Math.cos(this.time * 53 + l + r * 2) * shake) : 0;
        this.dummy.position.set(laneX(l) + jx, -TILE_DEPTH / 2 - sink, rowZ(r) + jz);
        this.dummy.quaternion.identity();
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.tiles.setMatrixAt(n++, this.dummy.matrix);
      }
    }
    this.tiles.count = n;
    this.tiles.instanceMatrix.needsUpdate = true;
  }

  /** 큐브 밖 바닥 높이: 남아 있는 길 돌 위면 돌 윗면, 아니면 용암. */
  private floorAt(w: Runner, x: number, z: number): number {
    const row = Math.round(-z / S);
    const lane = Math.round(x / S) + CENTER_LANE;
    if (row < Math.ceil(w.collapse) || !w.track.isSolid(row, lane)) return RENDER.lavaY;
    const sink = Math.max(0, w.collapse - row) * 3.2;
    return -sink;
  }

  /** 지금 밟고 있는 면의 효과를 캐릭터에 보여준다. */
  private updateAura(w: Runner, dt: number): void {
    const r = w.rider;
    const on = r.attached && w.alive;
    const kind: FaceKind = on ? w.riderKind : 'normal';
    const p = this.player.position;
    const fx = this.effects;
    this.kindColor.set(FACE_INFO[kind].color);
    const hex = this.kindColor.getHex();

    // 새 효과를 받으면 발밑에서 한 번 퍼진다
    if (kind !== this.auraKind) {
      if (kind !== 'normal') fx.burst(p.x, p.y + 0.4, p.z, 14, hex, 2.6, { up: 0.5, gravity: 2, life: 0.45, size: 0.11 });
      this.auraKind = kind;
    }

    // 몸 색: 효과 색으로 물든다
    this.playerMat.color.copy(this.baseColor).lerp(this.kindColor, kind === 'normal' ? 0 : 0.45);
    this.playerMat.emissive.copy(this.kindColor).multiplyScalar(kind === 'normal' ? 0 : 0.3);

    // 통통: 뛰어오를 때 늘어나고 착지 때 눌린다
    // 점프할 때마다 탱탱볼처럼 늘어나고, 착지하면 잠깐 눌린다
    if (r.grounded && !this.wasGrounded && on) this.squash = 1;
    this.squash = Math.max(0, this.squash - dt * 6);
    const air = on && !r.grounded ? Math.max(-0.2, Math.min(0.3, r.vh * 0.03)) : 0;
    const stretch = air - this.squash * 0.3;
    this.player.scale.set(1 - stretch * 0.5, 1 + stretch, 1 - stretch * 0.5);
    if (kind === 'bounce' && this.wasGrounded && !r.grounded && r.vh > 0) {
      fx.burst(p.x, p.y + 0.05, p.z, 12, hex, 2.4, { up: 0.15, gravity: 0, life: 0.35, size: 0.1 });
    }
    this.wasGrounded = r.grounded;

    // 선 이펙트
    let dx = 0, dz = 0, speed = 0, len = 0, spread = 0.55, lo = 0.15, hi = 0.95, back = false;
    const arrow = on ? w.arrow() : null;
    const sp = Math.hypot(r.vu, r.vv);
    if (kind === 'wind' && arrow) { dx = arrow[0]; dz = arrow[1]; speed = 7; len = 1.2; spread = 0.7; }
    else if (kind === 'speed' && sp > 1) { dx = -r.vu / sp; dz = -r.vv / sp; speed = 6; len = 0.9; spread = 0.3; lo = 0.2; hi = 0.8; back = true; }
    const show = len > 0;
    for (let i = 0; i < STREAKS; i++) {
      const m = this.streaks[i];
      m.visible = show;
      if (!show) continue;
      const sd = this.streakSeed[i];
      const range = back ? 1.6 : 2.4;
      const t = (this.time * speed / range + sd.off) % 1;
      const along = back ? 0.2 + t * range : (t - 0.5) * range;
      const fade = Math.sin(t * Math.PI);
      m.position.set(p.x + dx * along - dz * sd.side * spread, p.y + lo + sd.up * (hi - lo), p.z + dz * along + dx * sd.side * spread);
      m.rotation.set(0, Math.atan2(dx, dz), 0);
      const thick = 0.055;
      m.scale.set(thick, thick, len * (0.3 + 0.7 * fade));
    }
    if (show) this.streakMat.color.setHex(kind === 'wind' ? 0xe8e0ff : hex);

    // 알갱이
    this.auraTimer -= dt;
    if (kind !== 'normal' && this.auraTimer <= 0) {
      this.auraTimer = this.lowQuality ? 0.14 : 0.07;
      if (kind === 'gravity') {
        // 아래로 끌어당기는 알갱이
        const a = Math.random() * Math.PI * 2;
        fx.burst(p.x + Math.cos(a) * 0.4, p.y + 0.6 + Math.random() * 0.6, p.z + Math.sin(a) * 0.4, 2, hex, 0.1, { up: -40, gravity: 30, life: 0.35, size: 0.09 });
      } else if (kind === 'speed' && sp > 1) {
        fx.burst(p.x, p.y + 0.3 + Math.random() * 0.4, p.z, 1, hex, 0.4, { up: 0.2, gravity: 0, life: 0.35, size: 0.12 });
      } else if (kind === 'float') {
        // 천천히 떠오르는 방울
        const a = Math.random() * Math.PI * 2;
        fx.burst(p.x + Math.cos(a) * 0.45, p.y + Math.random() * 0.5, p.z + Math.sin(a) * 0.45, 1, Math.random() < 0.5 ? 0xffffff : hex, 0.1, { up: 12, gravity: -1, life: 0.7, size: 0.1 });
      } else if (kind === 'wind' && arrow) {
        fx.burst(p.x - arrow[0] * 0.8, p.y + 0.2 + Math.random() * 0.7, p.z - arrow[1] * 0.8, 1, 0xe8e0ff, 4, { dir: [arrow[0], arrow[1]], up: 0, gravity: 0, life: 0.4, size: 0.05 });
      } else if (kind === 'bounce' && r.grounded) {
        fx.burst(p.x, p.y + 0.05, p.z, 1, hex, 1, { up: 1, gravity: 4, life: 0.3, size: 0.07 });
      }
    }
  }

  snapCamera(): void {
    const w = this.world;
    if (!w) return;
    this.focus.set(w.cube.pos.x * 0.5, 0, w.cube.pos.z);
    this.camPos.set(this.focus.x + CAMERA.offset[0], CAMERA.offset[1], this.focus.z + CAMERA.offset[2]);
  }

  render(alpha: number, dt: number): void {
    const w = this.world;
    this.time += dt;
    this.lavaMat.uniforms.time.value = this.time;
    if (w) {
      this.updateTiles();
      const c = w.cube;
      this.ipos.lerpVectors(c.prevPos, c.pos, alpha);
      this.iquat.slerpQuaternions(c.prevQuat, c.quat, alpha);
      this.cubeMesh.position.copy(this.ipos);
      this.cubeMesh.quaternion.copy(this.iquat);

      // 캐릭터
      const r = w.rider;
      this.player.position.lerpVectors(r.prevWorld, r.world, alpha);
      this.player.rotation.y = r.facing;
      this.player.visible = !(w.cause && w.cause !== 'fell' && w.cause !== 'cube' && !w.alive) || Math.floor(this.time * 12) % 2 === 0;
      if (r.attached) {
        const px = this.player.position.x, pz = this.player.position.z;
        const s = c.surfaceAt(px, pz, this.ipos, this.iquat);
        // 큐브 위가 아니면 떨어질 바닥(길 돌이나 용암)에 빨갛게 표시해서 경고한다.
        const off = s === null;
        const ground = off ? this.floorAt(w, px, pz) : s;
        this.blob.visible = w.alive;
        this.blob.position.set(px, ground + 0.03, pz);
        // 높이 뜰수록 작고 진하게: 언제 내려앉는지 보인다
        const k = Math.min(1, Math.max(0, (this.player.position.y - ground) / 4));
        const sc = 1 - 0.3 * k;
        this.blob.scale.set(sc, 1, sc);
        const col = off ? 0xff2a1a : 0x1fd6ff;
        this.blobFill.color.setHex(col);
        this.blobEdge.color.setHex(col);
        this.blobFill.opacity = off ? 0.3 + 0.2 * Math.abs(Math.sin(this.time * 10)) : 0.4 + 0.25 * k;
        this.blobEdge.opacity = off ? 0.6 : 0.85;
        const top = this.player.position.y + 0.1, len = top - ground;
        this.dropLine.visible = off && w.alive && len > 0.05;
        if (this.dropLine.visible) {
          // 큐브 앞쪽(카메라 반대편)이면 바닥 원이 큐브에 가려지니 선을 진하고 굵게
          const hidden = pz < this.ipos.z - S / 2 + 0.2 && Math.abs(px - this.ipos.x) < S / 2 + 0.8;
          const th = hidden ? 0.07 : 0.035;
          this.dropMat.opacity = hidden ? 0.92 : 0.5;
          this.dropLine.position.set(px, ground + len / 2, pz);
          this.dropLine.scale.set(th, len, th);
        }
        // 표면이 기울어진 동안(구르는 중)에도 수평으로 둔다.
      } else { this.blob.visible = false; this.dropLine.visible = false; }
      this.updateAura(w, dt);

      // 불덩이
      for (let i = 0; i < MAX_FIRE; i++) {
        const f = w.fireballs[i];
        const ring = this.fireMarks[i], ball = this.fireBalls[i];
        ring.visible = ball.visible = !!f;
        if (!f) continue;
        const p = w.faceToWorld(f.u, f.v, 0.03, this.tmp, this.ipos, this.iquat);
        if (c.surfaceAt(p.x, p.z, this.ipos, this.iquat) === null) { ring.visible = false; p.y = RENDER.lavaY; }
        ring.position.copy(p);
        const k = f.t / f.delay;
        const rs = HAZARDS.fireballRadius * (1.6 - 0.6 * k);
        ring.scale.set(rs, rs, rs);
        ball.position.set(p.x, p.y + (1 - k) * 9 + 0.3, p.z);
        if (Math.random() < 0.6) this.effects.burst(ball.position.x, ball.position.y + 0.3, ball.position.z, 1, 0xff7a1a, 0.4, { up: 1.5, gravity: -1, life: 0.4, size: 0.16 });
      }

      // 불길
      const fl = w.flames[0];
      this.flameWall.visible = this.flameWarn.visible = false;
      if (fl) {
        const along = fl.axis === 0 ? 'u' : 'v';
        if (fl.t < HAZARDS.flameWarn) {
          const edge = -fl.sign * (S / 2 - 0.12);
          const p = w.faceToWorld(along === 'u' ? edge : 0, along === 'u' ? 0 : edge, 0.04, this.tmp, this.ipos, this.iquat);
          this.flameWarn.visible = Math.floor(this.time * 10) % 2 === 0;
          this.flameWarn.position.copy(p);
          this.flameWarn.scale.set(along === 'u' ? 0.24 : S, 0.06, along === 'u' ? S : 0.24);
        } else if (Math.abs(fl.pos) <= S / 2 + 0.05) {
          const p = w.faceToWorld(along === 'u' ? fl.pos : 0, along === 'u' ? 0 : fl.pos, HAZARDS.flameHeight / 2, this.tmp, this.ipos, this.iquat);
          this.flameWall.visible = true;
          this.flameWall.position.copy(p);
          const flick = 1 + Math.sin(this.time * 30) * 0.08;
          this.flameWall.scale.set(along === 'u' ? 0.22 : S, HAZARDS.flameHeight * flick, along === 'u' ? S : 0.22);
          if (Math.random() < 0.5) {
            const ex = along === 'u' ? p.x : p.x + (Math.random() - 0.5) * S;
            const ez = along === 'u' ? p.z + (Math.random() - 0.5) * S : p.z;
            this.effects.burst(ex, p.y, ez, 1, 0xffb03a, 1.2, { up: 1.6, gravity: -2, life: 0.35 });
          }
        }
      }

      // 보석
      for (let i = 0; i < MAX_GEMS; i++) {
        const g = w.gems[i];
        const m = this.gemMeshes[i];
        m.visible = !!g && (g.life > 1 || Math.floor(this.time * 10) % 2 === 0);
        if (!g) continue;
        const drop = Math.max(0, 1 - g.age / 0.35);
        const p = w.faceToWorld(g.u, g.v, 0.5 + Math.sin(this.time * 4 + i) * 0.08 + drop * drop * 8, this.tmp, this.ipos, this.iquat);
        m.position.copy(p);
        m.rotation.y = this.time * 2.5 + i;
      }

      // 카메라
      const tx = this.ipos.x * 0.5, tz = this.ipos.z;
      const k = 1 - Math.exp(-CAMERA.follow * dt);
      this.focus.x += (tx - this.focus.x) * k;
      this.focus.z += (tz - this.focus.z) * k;
      this.camPos.set(this.focus.x + CAMERA.offset[0], CAMERA.offset[1], this.focus.z + CAMERA.offset[2]);
      this.lava.position.x = this.focus.x;
      this.lava.position.z = this.focus.z - 40;
      this.lavaMat.uniforms.center.value.copy(this.focus);
      this.sun.position.set(this.focus.x + 8, 22, this.focus.z + 6);
      this.sun.target.position.set(this.focus.x, 0, this.focus.z - 2);

      // 불씨
      this.emberTimer -= dt;
      if (this.emberTimer <= 0) {
        this.emberTimer = this.lowQuality ? 0.12 : 0.05;
        const ex = this.focus.x + (Math.random() - 0.5) * 30, ez = this.focus.z - Math.random() * 30 + 6;
        this.effects.burst(ex, RENDER.lavaY + 0.1, ez, 1, Math.random() < 0.5 ? 0xffa030 : 0xff5a1a, 0.6, { up: 3, gravity: -0.5, life: 1.6, size: 0.07 });
      }
    }

    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sh = this.shake * this.shake * CAMERA.shakeAmount * 20;
    this.camera.position.set(this.camPos.x + (Math.random() - 0.5) * sh, this.camPos.y + (Math.random() - 0.5) * sh, this.camPos.z);
    this.camera.lookAt(this.focus.x + CAMERA.look[0], CAMERA.look[1], this.focus.z + CAMERA.look[2]);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
