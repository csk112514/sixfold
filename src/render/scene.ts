// Three.js view of the simulation. Shared geometry/materials, instanced terrain per course chunk,
// interpolated poses between fixed steps. Owns every GPU resource it creates and disposes them.
import {
  AmbientLight, BoxGeometry, BufferGeometry, CapsuleGeometry, CircleGeometry, Color, CylinderGeometry,
  DirectionalLight, EdgesGeometry, Group, HemisphereLight, InstancedMesh, LineBasicMaterial, LineSegments,
  Material, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, OctahedronGeometry,
  PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer, Fog,
} from 'three';
import { CAMERA, RENDER } from '../config';
import type { BoxKind } from '../game/collision';
import type { World } from '../game/world';
import { applyAtlasUVs, makeFaceAtlas } from './textures';
import { Effects } from './effects';

const KIND_COLORS: Record<BoxKind, number> = {
  ground: 0x6f80a8,
  wall: 0x58648a,
  hazard: 0xff3355,
  ceiling: 0x8e6fd8,
  goal: 0xffffff,
  platform: 0xffc531,
};

function gridMaterial(color: number, opts: { emissive?: number } = {}): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color, emissive: opts.emissive ?? 0x000000 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvec4 wp4 = modelMatrix * vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nwp4 = modelMatrix * instanceMatrix * vec4(transformed, 1.0);\n#endif\nvWPos = wp4.xyz;\nvWNormal = normalize(mat3(modelMatrix) * objectNormal);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          // cell grid lines on top faces, height bands on side faces
          vec2 g = abs(fract(vWPos.xz + 0.5) - 0.5);
          float line = 1.0 - smoothstep(0.0, 0.035, min(g.x, g.y));
          float top = step(0.5, vWNormal.y);
          diffuseColor.rgb *= mix(1.0, 0.72, line * top);
          diffuseColor.rgb *= mix(0.78, 1.1, top);
          float band = 1.0 - smoothstep(0.0, 0.03, abs(fract(vWPos.y) - 0.5) - 0.47);
          diffuseColor.rgb *= mix(1.0, 0.9, band * (1.0 - top));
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
  private courseGroup = new Group();
  private ownedGeometries: BufferGeometry[] = [];
  private ownedMaterials: Material[] = [];
  private chunkMeshes: { mesh: InstancedMesh; x0: number; x1: number }[] = [];

  // Shared resources (live as long as the view).
  private readonly unitBox = new BoxGeometry(1, 1, 1);
  private readonly mats: Record<string, Material>;
  private readonly cubeMesh: Mesh;
  private readonly cubeOutline: LineSegments;
  private readonly player: Group;
  private readonly playerBody: Mesh;
  private readonly shadowBlob: Mesh;
  private platformMesh: InstancedMesh | null = null;
  private gemMesh: InstancedMesh | null = null;
  private gateMesh: InstancedMesh | null = null;
  private flag: Group | null = null;

  private world: World | null = null;
  private readonly focus = new Vector3();
  private readonly camTarget = new Vector3();
  private shake = 0;
  shakeEnabled = true;
  private time = 0;
  private lowQuality = false;
  private readonly tmpV = new Vector3();
  private readonly tmpV2 = new Vector3();
  private readonly dummy = new Object3D();

  constructor(private readonly container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setClearColor(0x232a44);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.tabIndex = -1;

    this.camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 200);
    this.scene.fog = new Fog(0x232a44, 28, 64);
    this.scene.add(new HemisphereLight(0xdde8ff, 0x4a4058, 2.4));
    this.scene.add(new AmbientLight(0xffffff, 0.45));
    this.sun = new DirectionalLight(0xfff2dd, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(RENDER.shadowMapSize, RENDER.shadowMapSize);
    const sc = this.sun.shadow.camera;
    sc.left = -12; sc.right = 12; sc.top = 12; sc.bottom = -12; sc.near = 1; sc.far = 50;
    this.sun.shadow.bias = -0.0008;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.courseGroup);

    this.mats = {
      solid: gridMaterial(0xffffff),
      hazard: gridMaterial(0xffffff, { emissive: 0x7a0016 }),
      platform: gridMaterial(KIND_COLORS.platform, { emissive: 0x2a1c00 }),
      cube: new MeshLambertMaterial({ map: makeFaceAtlas() }),
      outline: new LineBasicMaterial({ color: 0x10121a }),
      player: new MeshLambertMaterial({ color: 0xf5f7ff }),
      visor: new MeshBasicMaterial({ color: 0x1f2a44 }),
      blob: new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }),
      gem: new MeshLambertMaterial({ color: 0xffe066, emissive: 0x6b4d00 }),
      gate: new MeshLambertMaterial({ color: 0xffffff }),
      flag: new MeshLambertMaterial({ color: 0xff5c7a, emissive: 0x330010 }),
    };

    const cubeGeo = new BoxGeometry(1, 1, 1);
    applyAtlasUVs(cubeGeo);
    this.cubeMesh = new Mesh(cubeGeo, this.mats.cube);
    this.cubeMesh.castShadow = true;
    this.cubeMesh.receiveShadow = true;
    this.cubeOutline = new LineSegments(new EdgesGeometry(new BoxGeometry(1.005, 1.005, 1.005)), this.mats.outline);
    this.cubeMesh.add(this.cubeOutline);
    this.scene.add(this.cubeMesh);

    this.player = new Group();
    const body = new CapsuleGeometry(0.26, 0.38, 4, 12);
    this.playerBody = new Mesh(body, this.mats.player);
    this.playerBody.position.y = 0.45;
    this.playerBody.castShadow = true;
    const visor = new Mesh(new BoxGeometry(0.34, 0.12, 0.12), this.mats.visor);
    visor.position.set(0, 0.62, 0.21);
    this.player.add(this.playerBody, visor);
    this.scene.add(this.player);

    this.shadowBlob = new Mesh(new CircleGeometry(0.28, 20), this.mats.blob);
    this.shadowBlob.rotation.x = -Math.PI / 2;
    this.shadowBlob.renderOrder = 1;
    this.scene.add(this.shadowBlob);

    this.effects = new Effects(this.scene);
    window.addEventListener('resize', () => this.resize());
    this.resize();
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
    // Keep the whole course width visible on tall/narrow windows.
    this.camera.fov = this.camera.aspect < 1.2 ? CAMERA.fov * Math.min(1.6, 1.2 / this.camera.aspect) : CAMERA.fov;
    this.camera.updateProjectionMatrix();
  }

  /** Build meshes for a course, disposing the previous course's resources. */
  setWorld(world: World): void {
    this.clearCourse();
    this.world = world;
    const c = world.course;
    const chunks = new Map<number, { solid: typeof c.boxes; hazard: typeof c.boxes }>();
    for (const b of c.boxes) {
      let e = chunks.get(b.chunk);
      if (!e) chunks.set(b.chunk, (e = { solid: [], hazard: [] }));
      (b.kind === 'hazard' ? e.hazard : e.solid).push(b);
    }
    const color = new Color();
    for (const [, e] of chunks) {
      for (const [list, mat] of [[e.solid, this.mats.solid], [e.hazard, this.mats.hazard]] as const) {
        if (!list.length) continue;
        const mesh = new InstancedMesh(this.unitBox, mat, list.length);
        let x0 = Infinity, x1 = -Infinity;
        list.forEach((b, i) => {
          const sx = b.max[0] - b.min[0], sy = b.max[1] - b.min[1], sz = b.max[2] - b.min[2];
          this.dummy.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
          this.dummy.scale.set(sx, sy, sz);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          mesh.setMatrixAt(i, this.dummy.matrix);
          let col = KIND_COLORS[b.kind];
          if (b.kind === 'ground') {
            // lighter with height so levels read clearly
            const lv = Math.max(0, Math.min(4, b.max[1]));
            color.setHex(col).offsetHSL(0, 0, 0.05 * lv);
          } else if (b.kind === 'goal') {
            color.setHex(0xf2f2f2);
          } else color.setHex(col);
          mesh.setColorAt(i, color);
          x0 = Math.min(x0, b.min[0]);
          x1 = Math.max(x1, b.max[0]);
        });
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.computeBoundingSphere();
        this.courseGroup.add(mesh);
        this.chunkMeshes.push({ mesh, x0, x1 });
      }
    }

    if (world.platforms.length) {
      this.platformMesh = new InstancedMesh(this.unitBox, this.mats.platform, world.platforms.length);
      this.platformMesh.receiveShadow = true;
      this.platformMesh.frustumCulled = false;
      this.courseGroup.add(this.platformMesh);
    }
    if (c.gems.length) {
      const gg = new OctahedronGeometry(0.22);
      this.ownedGeometries.push(gg);
      this.gemMesh = new InstancedMesh(gg, this.mats.gem, c.gems.length);
      this.gemMesh.frustumCulled = false;
      this.courseGroup.add(this.gemMesh);
    }
    // Checkpoint gates: two posts per checkpoint.
    const postGeo = new BoxGeometry(0.16, 2.2, 0.16);
    this.ownedGeometries.push(postGeo);
    this.gateMesh = new InstancedMesh(postGeo, this.mats.gate, Math.max(1, c.checkpoints.length * 2));
    c.checkpoints.forEach((cp, i) => {
      for (let k = 0; k < 2; k++) {
        this.dummy.position.set(cp.x - 0.5, cp.height + 1.1, k ? 4.6 : -0.6);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.gateMesh!.setMatrixAt(i * 2 + k, this.dummy.matrix);
        this.gateMesh!.setColorAt(i * 2 + k, color.setHex(0x8c93a8));
      }
    });
    this.gateMesh.castShadow = false;
    this.gateMesh.computeBoundingSphere();
    this.courseGroup.add(this.gateMesh);

    // Goal flag.
    const g = c.goal;
    this.flag = new Group();
    const poleGeo = new CylinderGeometry(0.05, 0.05, 3, 8);
    const clothGeo = new BoxGeometry(0.9, 0.55, 0.04);
    this.ownedGeometries.push(poleGeo, clothGeo);
    const pole = new Mesh(poleGeo, this.mats.gate);
    pole.position.y = 1.5;
    const cloth = new Mesh(clothGeo, this.mats.flag);
    cloth.position.set(0.47, 2.65, 0);
    this.flag.add(pole, cloth);
    this.flag.position.set(g.x1 + 0.4, g.height, -0.4);
    this.courseGroup.add(this.flag);

    this.updateGates();
    this.snapCamera();
  }

  private clearCourse(): void {
    for (const ch of this.chunkMeshes) ch.mesh.dispose();
    this.chunkMeshes = [];
    this.platformMesh?.dispose();
    this.gemMesh?.dispose();
    this.gateMesh?.dispose();
    this.platformMesh = this.gemMesh = this.gateMesh = null;
    this.flag = null;
    this.courseGroup.clear();
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.ownedGeometries = [];
    this.ownedMaterials = [];
    this.effects.clear();
  }

  updateGates(): void {
    const w = this.world;
    if (!w || !this.gateMesh) return;
    const color = new Color();
    w.course.checkpoints.forEach((_, i) => {
      const on = i <= w.checkpoint;
      for (let k = 0; k < 2; k++) this.gateMesh!.setColorAt(i * 2 + k, color.setHex(on ? 0x5cffb0 : 0x8c93a8));
    });
    if (this.gateMesh.instanceColor) this.gateMesh.instanceColor.needsUpdate = true;
  }

  addShake(amount: number): void {
    if (this.shakeEnabled) this.shake = Math.min(0.25, this.shake + amount);
  }

  snapCamera(): void {
    if (!this.world) return;
    this.computeFocus(1, this.focus);
    this.camTarget.copy(this.focus);
    this.placeCamera();
  }

  private computeFocus(alpha: number, out: Vector3): Vector3 {
    const w = this.world!;
    const p = this.tmpV.copy(w.player.prevPos).lerp(w.player.pos, alpha);
    const c = this.tmpV2.copy(w.cube.prevPos).lerp(w.cube.pos, alpha);
    out.copy(p).lerp(c, CAMERA.cubeWeight);
    out.x += CAMERA.lookAhead[0];
    out.y = Math.max(out.y, 0) + CAMERA.lookAhead[1];
    out.z = 2 + CAMERA.lookAhead[2] + (out.z - 2) * 0.35;
    return out;
  }

  private placeCamera(): void {
    const o = CAMERA.offset;
    this.camera.position.set(this.camTarget.x + o[0], this.camTarget.y + o[1], this.camTarget.z + o[2]);
    this.camera.lookAt(this.camTarget);
    if (this.shake > 0.001) {
      const s = this.shake * CAMERA.shakeAmount * 10;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
  }

  /** Project a world XZ direction to a screen angle (radians, 0 = up, clockwise). */
  screenAngleOf(dx: number, dz: number): number {
    const a = this.tmpV.copy(this.camTarget).project(this.camera);
    const ax = a.x, ay = a.y;
    const b = this.tmpV.set(this.camTarget.x + dx, this.camTarget.y, this.camTarget.z + dz).project(this.camera);
    const sx = (b.x - ax) * this.camera.aspect;
    const sy = b.y - ay;
    return Math.atan2(sx, sy);
  }

  render(alpha: number, frameDt: number): void {
    this.time += frameDt;
    const w = this.world;
    if (w) {
      // Cube.
      this.cubeMesh.position.copy(w.cube.prevPos).lerp(w.cube.pos, alpha);
      this.cubeMesh.quaternion.copy(w.cube.prevQuat).slerp(w.cube.quat, alpha);
      // Player.
      const pp = this.tmpV.copy(w.player.prevPos).lerp(w.player.pos, alpha);
      this.player.position.copy(pp);
      const target = w.player.facing;
      let d = target - this.player.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.player.rotation.y += d * Math.min(1, frameDt * 14);
      const squash = w.player.grounded ? 1 : 1.06;
      this.playerBody.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
      this.player.visible = w.respawnTimer <= 0 || Math.floor(this.time * 20) % 2 === 0;
      // Landing marker: highest surface under the player.
      const gy = this.groundBelow(pp.x, pp.y + 0.2, pp.z);
      if (gy !== null) {
        this.shadowBlob.visible = true;
        this.shadowBlob.position.set(pp.x, gy + 0.015, pp.z);
        const hgt = Math.max(0, pp.y - gy);
        const s = Math.max(0.35, 1 - hgt * 0.15);
        this.shadowBlob.scale.set(s, s, s);
      } else this.shadowBlob.visible = false;
      // Platforms.
      if (this.platformMesh) {
        w.platforms.forEach((p, i) => {
          this.dummy.position.set(
            p.prevX + (p.x - p.prevX) * alpha, p.prevTop + (p.top - p.prevTop) * alpha - 0.5, p.prevZ + (p.z - p.prevZ) * alpha);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.platformMesh!.setMatrixAt(i, this.dummy.matrix);
        });
        this.platformMesh.instanceMatrix.needsUpdate = true;
      }
      // Gems spin.
      if (this.gemMesh) {
        w.course.gems.forEach((g, i) => {
          this.dummy.position.set(g[0], g[1] + Math.sin(this.time * 2 + i) * 0.08, g[2]);
          this.dummy.rotation.set(0, this.time * 2 + i, 0);
          const s = w.gemsTaken[i] ? 0 : 1;
          this.dummy.scale.set(s, s, s);
          this.dummy.updateMatrix();
          this.gemMesh!.setMatrixAt(i, this.dummy.matrix);
        });
        this.gemMesh.instanceMatrix.needsUpdate = true;
      }
      if (this.flag) this.flag.children[1].rotation.y = Math.sin(this.time * 3) * 0.25;
      // Hazard glow pulse.
      (this.mats.hazard as MeshLambertMaterial).emissive.setRGB(0.45 + 0.2 * Math.sin(this.time * 9), 0.0, 0.08);

      // Camera.
      this.computeFocus(alpha, this.focus);
      const k = 1 - Math.exp(-CAMERA.follow * frameDt);
      this.camTarget.lerp(this.focus, k);
      this.shake = Math.max(0, this.shake - frameDt * 1.5);
      this.placeCamera();
      // Shadow camera follows the view.
      this.sun.position.set(this.camTarget.x - 6, this.camTarget.y + 14, this.camTarget.z + 8);
      this.sun.target.position.copy(this.camTarget);
      // Chunk activation: only chunks near the camera are drawn.
      for (const ch of this.chunkMeshes) ch.mesh.visible = ch.x1 > this.camTarget.x - 22 && ch.x0 < this.camTarget.x + 26;
    }
    this.effects.update(frameDt);
    this.renderer.render(this.scene, this.camera);
  }

  private groundBelow(x: number, y: number, z: number): number | null {
    const w = this.world!;
    let best: number | null = null;
    for (const b of w.hash.query(x - 0.05, y - 30, z - 0.05, x + 0.05, y, z + 0.05)) {
      if (b.kind === 'goal') continue;
      if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ && b.maxY <= y && (best === null || b.maxY > best)) best = b.maxY;
    }
    for (const p of w.platforms)
      if (x > p.minX && x < p.maxX && z > p.minZ && z < p.maxZ && p.top <= y && (best === null || p.top > best)) best = p.top;
    const c = w.cube;
    if (Math.abs(x - c.pos.x) < 0.5 && Math.abs(z - c.pos.z) < 0.5) {
      const top = c.pos.y + 0.5;
      if (top <= y + 0.05 && (best === null || top > best)) best = top;
    }
    return best;
  }

  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }
}
