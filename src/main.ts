import './style.css';
import { CUBE, SIM } from './config';
import { Audio } from './core/audio';
import { Action, Input } from './core/input';
import { FixedLoop } from './core/loop';
import { storage } from './core/storage';
import type { CubeCommand } from './game/cube';
import { baseCourse, CourseData, generateCourse } from './game/course';
import { CUBE_FACES, FACE_INFO } from './game/faces';
import { RollDir } from './game/orientation';
import { NO_INPUT, SimEvent, SimInput, World } from './game/world';
import { GameView } from './render/scene';
import { Hud } from './ui/hud';
import { Menus, Options, RecordEntry } from './ui/menus';

type State = 'menu' | 'playing' | 'paused' | 'cleared';

const RECORDS_KEY = 'sixfold.records.v1';
const OPTIONS_KEY = 'sixfold.options.v1';

const ROLL_OF: Partial<Record<Action, RollDir>> = { rollRight: 0, rollLeft: 1, rollUp: 2, rollDown: 3 };

function cubeCommandOf(a: Action | null, allowYaw = true): CubeCommand | null {
  if (!a) return null;
  const d = ROLL_OF[a];
  if (d !== undefined) return { type: 'roll', dir: d };
  if (!allowYaw) return null;
  if (a === 'yawLeft') return { type: 'yaw', right: false };
  if (a === 'yawRight') return { type: 'yaw', right: true };
  return null;
}

class Game {
  private state: State = 'menu';
  private world: World;
  private readonly view: GameView;
  private readonly hud: Hud;
  private readonly menus: Menus;
  private readonly input: Input;
  private readonly audio = new Audio();
  private readonly loop: FixedLoop;
  private options: Options;
  private records: Record<string, RecordEntry>;
  private effectTimer = 0;
  private lastFace: string | null = null;
  private fps = { frames: 0, time: 0, value: 0 };

  constructor(private readonly root: HTMLElement) {
    this.options = { shake: true, lowQuality: false, volume: 0.6, ...storage.getJSON<Partial<Options>>(OPTIONS_KEY, {}) };
    this.records = storage.getJSON<Record<string, RecordEntry>>(RECORDS_KEY, {});

    const stage = document.createElement('div');
    stage.className = 'stage';
    root.appendChild(stage);
    this.view = new GameView(stage);
    this.hud = new Hud(root);
    this.hud.screenAngle = (dx, dz) => this.view.screenAngleOf(dx, dz);
    this.menus = new Menus(root, {
      playBase: () => this.play(baseCourse()),
      playSeed: (s) => this.play(generateCourse(s)),
      resume: () => this.resume(),
      restartCheckpoint: () => { this.world.respawn(); this.resume(); },
      restartCourse: () => this.play(this.world.course),
      toMenu: () => this.toMenu(),
      optionsChanged: (o) => this.applyOptions(o),
      click: () => { this.audio.unlock(); this.audio.play('click'); },
    }, this.options);

    this.input = new Input();
    this.input.onAnyKey = () => this.audio.unlock();
    this.input.onAction = (a) => {
      if (a === 'pause') {
        if (this.state === 'playing') this.pause();
        else if (this.state === 'paused') this.resume();
      }
    };
    root.addEventListener('pointerdown', () => { this.audio.unlock(); root.focus(); });
    window.addEventListener('blur', () => this.autoPause());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.autoPause(); });

    this.world = new World(baseCourse());
    this.view.setWorld(this.world);
    this.applyOptions(this.options);

    this.loop = new FixedLoop({
      hz: SIM.hz,
      maxFrameDelta: SIM.maxFrameDelta,
      maxStepsPerFrame: SIM.maxStepsPerFrame,
      step: (dt) => this.step(dt),
      render: (alpha, dt) => this.render(alpha, dt),
    });
    this.toMenu();
    this.loop.start();
    root.focus();
  }

  private applyOptions(o: Options): void {
    this.options = o;
    this.view.shakeEnabled = o.shake;
    this.view.setLowQuality(o.lowQuality);
    this.view.effects.density = o.lowQuality ? 0.5 : 1;
    this.audio.setVolume(o.volume);
    storage.setJSON(OPTIONS_KEY, o);
  }

  play(course: CourseData): void {
    this.world = new World(course);
    this.view.setWorld(this.world);
    this.hud.reset();
    this.hud.show(true);
    this.menus.hideAll();
    this.input.clear();
    this.state = 'playing';
    this.loop.resetClock();
    this.root.focus();
    this.hud.toast(course.name, 1.4);
  }

  private toMenu(): void {
    this.state = 'menu';
    this.hud.show(false);
    this.menus.showStart(this.records, storage.persistent);
  }

  private pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.clear();
    this.menus.showPause(true);
    this.audio.suspend();
  }

  private autoPause(): void {
    this.input.clear();
    this.pause();
  }

  private resume(): void {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.input.clear();
    this.menus.showPause(false);
    this.loop.resetClock();
    this.audio.resume();
    this.root.focus();
  }

  private readInput(): SimInput {
    const i = this.input;
    let mx = 0, mz = 0;
    if (i.isDown('moveRight')) mx += 1;
    if (i.isDown('moveLeft')) mx -= 1;
    if (i.isDown('moveDown')) mz += 1;
    if (i.isDown('moveUp')) mz -= 1;
    const l = Math.hypot(mx, mz);
    if (l > 0) { mx /= l; mz /= l; }
    return {
      moveX: mx,
      moveZ: mz,
      jumpPressed: i.wasPressed('jump'),
      cubeCommand: cubeCommandOf(i.latestPressedCube()),
      cubeHeld: CUBE.holdToRepeat ? cubeCommandOf(i.latestHeld(), false) : null,
      restart: i.wasPressed('restart'),
    };
  }

  private step(dt: number): void {
    if (this.state !== 'playing') {
      if (this.state === 'menu' || this.state === 'cleared') this.world.step(dt, NO_INPUT);
      return;
    }
    const inp = this.readInput();
    this.input.consume();
    this.world.step(dt, inp);
    for (const e of this.world.events) this.onEvent(e);
    this.world.events.length = 0;
  }

  private onEvent(e: SimEvent): void {
    const fx = this.view.effects;
    switch (e.type) {
      case 'cubeSettle':
        if (e.move === 'roll') {
          this.audio.play('thud');
          this.view.addShake(0.06);
          fx.burst(e.x, e.y - 0.45, e.z, 8, 0xcfd6ea, 2.2, { up: 0.6, life: 0.35 });
        } else this.audio.play('yaw');
        break;
      case 'cubeLand':
        this.audio.play('thud', Math.min(1.4, 0.6 + e.speed * 0.08));
        this.view.addShake(0.1);
        fx.burst(e.x, e.y - 0.45, e.z, 12, 0xcfd6ea, 3, { up: 0.6 });
        break;
      case 'cubeBlocked':
        this.audio.play('blocked');
        break;
      case 'jump':
        if (e.face === 'jump') {
          this.audio.play('bigJump');
          fx.burst(e.x, e.y, e.z, 14, 0x4cd964, 3.5, { up: 1.4 });
        } else {
          this.audio.play('jump');
          fx.burst(e.x, e.y, e.z, 4, 0xffffff, 1.2, { up: 0.4, life: 0.25 });
        }
        break;
      case 'land':
        if (e.speed > 4) {
          this.audio.play('land', Math.min(1, e.speed / 12));
          fx.burst(e.x, e.y + 0.02, e.z, 5, 0xffffff, 1.4, { up: 0.3, life: 0.25 });
        }
        break;
      case 'gem':
        this.audio.play('gem');
        fx.burst(e.x, e.y, e.z, 14, 0xffe066, 2.5, { up: 1, gravity: 3 });
        break;
      case 'checkpoint':
        this.audio.play('checkpoint');
        this.view.updateGates();
        this.hud.toast(`체크포인트 ${e.index + 1}`);
        break;
      case 'death': {
        this.audio.play('death');
        this.view.addShake(0.12);
        const p = e.cause === 'cube' ? this.world.cube.pos : this.world.player.pos;
        fx.burst(p.x, Math.max(p.y, this.world.killY + 1), p.z, 18, 0xff4466, 3, { up: 1 });
        this.hud.toast(e.cause === 'hazard' ? '감전!' : e.cause === 'cube' ? '큐브가 떨어졌다' : '낙사', 1);
        break;
      }
      case 'respawn':
        this.input.clear();
        this.view.snapCamera();
        break;
      case 'clear':
        this.onClear(e.time, e.gems);
        break;
      default:
        break;
    }
  }

  private onClear(time: number, gems: number): void {
    this.state = 'cleared';
    this.audio.play('clear');
    const id = this.world.course.id;
    const prev = this.records[id];
    const newRecord = !prev || time < prev.best;
    this.records[id] = {
      best: newRecord ? time : prev.best,
      gems: Math.max(prev?.gems ?? 0, gems),
      clears: (prev?.clears ?? 0) + 1,
    };
    storage.setJSON(RECORDS_KEY, this.records);
    this.hud.show(false);
    this.menus.showClear({
      time, gems, totalGems: this.world.course.gems.length, best: this.records[id].best, newRecord,
      deaths: this.world.deaths, seed: this.world.course.seed,
    });
  }

  private render(alpha: number, dt: number): void {
    if (this.state === 'playing') {
      this.hud.update(this.world, dt);
      this.continuousEffects(dt);
    }
    this.view.render(this.state === 'paused' ? 1 : alpha, this.state === 'paused' ? 0 : dt);
    this.fps.frames++;
    this.fps.time += dt;
    if (this.fps.time >= 1) {
      this.fps.value = this.fps.frames / this.fps.time;
      this.fps.frames = 0;
      this.fps.time = 0;
    }
  }

  private continuousEffects(dt: number): void {
    const pl = this.world.player;
    const f = pl.activeFace;
    if (f !== this.lastFace) {
      if (f === 'boost' || f === 'wind') this.audio.play('boost');
      this.lastFace = f;
    }
    this.effectTimer -= dt;
    if ((f === 'boost' || f === 'wind') && this.effectTimer <= 0 && pl.ground && pl.ground.kind === 'cube') {
      this.effectTimer = 0.07;
      const v = pl.faceArrow(this.world.cube, pl.ground.face, pl.prevPos.clone());
      if (v) {
        const color = parseInt(FACE_INFO[f].color.slice(1), 16);
        this.view.effects.burst(pl.pos.x - v.x * 0.3, pl.pos.y + 0.1, pl.pos.z - v.z * 0.3, 2, color, 3, { dir: [v.x, v.z], up: 0.2, gravity: 0, life: 0.3 });
      }
    }
  }

  /** Read-only snapshot for automated browser tests. */
  debug() {
    const w = this.world;
    return {
      state: this.state,
      course: w.course.id,
      cube: { cell: [...w.cube.cell], state: w.cube.state, mode: w.cube.mode, top: CUBE_FACES[w.cube.top].kind },
      player: { x: w.player.pos.x, y: w.player.pos.y, z: w.player.pos.z, grounded: w.player.grounded },
      elapsed: w.elapsed,
      deaths: w.deaths,
      checkpoint: w.checkpoint,
      finished: w.finished,
      ticks: w.ticks,
      drawCalls: this.view.drawCalls,
      fps: this.fps.value,
      canvas: { w: this.view.renderer.domElement.width, h: this.view.renderer.domElement.height },
      records: this.records,
    };
  }
}

const root = document.getElementById('app')!;
const game = new Game(root);
(window as unknown as { __sixfold: unknown }).__sixfold = {
  debug: () => game.debug(),
  playBase: () => game.play(baseCourse()),
  playSeed: (s: number) => game.play(generateCourse(s)),
  world: () => (game as unknown as { world: World }).world,
};
