// Pooled particles in a single InstancedMesh (one draw call, no per-frame allocation).
import { BoxGeometry, Color, InstancedMesh, MeshBasicMaterial, Object3D, Scene } from 'three';

const MAX = 160;

interface P {
  life: number;
  max: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  size: number;
  gravity: number;
}

export class Effects {
  private mesh: InstancedMesh;
  private ps: P[] = [];
  private next = 0;
  private dummy = new Object3D();
  private color = new Color();
  enabled = true;
  /** Scale on particle counts (low quality uses fewer). */
  density = 1;

  constructor(scene: Scene) {
    const geo = new BoxGeometry(1, 1, 1);
    const mat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
    this.mesh = new InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < MAX; i++) {
      this.ps.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, gravity: 0 });
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.setHex(0xffffff));
    }
    scene.add(this.mesh);
  }

  burst(x: number, y: number, z: number, count: number, color: number, speed: number, opts: { up?: number; dir?: [number, number]; gravity?: number; size?: number; life?: number } = {}): void {
    if (!this.enabled) return;
    const n = Math.max(1, Math.round(count * this.density));
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX;
      const p = this.ps[i];
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.6);
      p.x = x; p.y = y; p.z = z;
      p.vx = Math.cos(a) * s;
      p.vz = Math.sin(a) * s;
      p.vy = (opts.up ?? 1) * (0.5 + Math.random()) * speed * 0.6;
      if (opts.dir) {
        p.vx = opts.dir[0] * speed * (0.7 + Math.random() * 0.6) + (Math.random() - 0.5);
        p.vz = opts.dir[1] * speed * (0.7 + Math.random() * 0.6) + (Math.random() - 0.5);
      }
      p.gravity = opts.gravity ?? 9;
      p.size = (opts.size ?? 0.09) * (0.7 + Math.random() * 0.6);
      p.max = p.life = (opts.life ?? 0.45) * (0.7 + Math.random() * 0.6);
      this.mesh.setColorAt(i, this.color.setHex(color));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number): void {
    let any = false;
    for (let i = 0; i < MAX; i++) {
      const p = this.ps[i];
      if (p.life <= 0) continue;
      any = true;
      p.life -= dt;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const s = p.life > 0 ? p.size * (p.life / p.max) : 0;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.set(s, s, s);
      this.dummy.rotation.set(p.life * 5, p.life * 3, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    for (const p of this.ps) p.life = 0;
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < MAX; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
