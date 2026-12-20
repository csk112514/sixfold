import './style.css';
import { SIM } from './config';
import { Audio } from './core/audio';
import { Action, Input } from './core/input';
import { FixedLoop } from './core/loop';
import { storage } from './core/storage';
import { dailyLabel, dailySeed, todayKey } from './core/daily';
import { copyText } from './core/clipboard';
import { FACE_INFO } from './game/faces';
import { CubeCmd, NO_INPUT, Runner, SimEvent, SimInput } from './game/runner';
import { GameView } from './render/scene';
import { Hud } from './ui/hud';
import { Touch } from './ui/touch';
import { Menus, Options, Records } from './ui/menus';

type State = 'menu' | 'playing' | 'paused' | 'over';

const RECORDS_KEY = 'sixfold.run.v1';
const OPTIONS_KEY = 'sixfold.options.v1';
const DAILY_KEY = 'sixfold.daily.v1';

interface DailyRec { date: string; best: number; runs: number }

const CUBE_OF: Partial<Record<Action, CubeCmd>> = {
  rollLeft: 'left', rollRight: 'right', rollUp: 'forward', yawLeft: 'yawLeft', yawRight: 'yawRight',
};

const DEATH_TEXT: Record<string, string> = {
  fell: 'Into the lava', cube: 'Cube sank', flame: 'Scorched',
};

class Game {
  private state: State = 'menu';
  private world: Runner;
  private readonly view: GameView;
  private readonly hud: Hud;
  private readonly touch: Touch;
  private readonly menus: Menus;
  private readonly input: Input;
  private readonly audio = new Audio();
  private readonly loop: FixedLoop;
  private options: Options;
  private records: Records;
  private fps = { frames: 0, time: 0, value: 0 };
  private attract = 1;
  /** 지금 판이 데일리인지 (Retry 해도 유지). */
  private daily = false;
  private dailyRec: DailyRec;
  /** 테스트에서 시드를 고정할 때만 쓴다. */
  nextSeed: number | null = null;

  constructor(private readonly root: HTMLElement) {
    this.options = { shake: true, lowQuality: false, volume: 0.6, music: true, ...storage.getJSON<Partial<Options>>(OPTIONS_KEY, {}) };
    this.records = { best: 0, bestGems: 0, runs: 0, ...storage.getJSON<Partial<Records>>(RECORDS_KEY, {}) };
    this.dailyRec = storage.getJSON<DailyRec>(DAILY_KEY, { date: '', best: 0, runs: 0 });

    const stage = document.createElement('div');
    stage.className = 'stage';
    root.appendChild(stage);
    this.view = new GameView(stage);
    this.hud = new Hud(root);
    this.hud.screenAngle = (dx, dz) => this.view.screenAngleOf(dx, dz);
    // 모바일 조이스틱은 HUD 안에 둔다 (HUD 와 같이 보이고, 메뉴 화면이 위를 덮는다)
    this.touch = new Touch(this.hud.root);
    this.touch.onPause = () => this.pause();
    this.menus = new Menus(root, {
      play: () => this.play(false),
      daily: () => this.play(true),
      retry: () => this.play(this.daily),
      share: () => copyText(this.shareText()),
      resume: () => this.resume(),
      toMenu: () => this.toMenu(),
      optionsChanged: (o) => this.applyOptions(o),
      click: () => { this.audio.unlock(); this.audio.play('click'); },
    }, this.options);

    this.input = new Input();
    this.input.onAnyKey = () => this.audio.unlock();
    this.input.onAction = (a) => {
      if (a === 'pause') {
        if (this.menus.backFromSettings()) return;
        if (this.state === 'playing') this.pause();
        else if (this.state === 'paused') this.resume();
      } else if (a === 'restart' && this.state === 'over') this.play(this.daily);
      else if (a === 'jump' && this.state === 'over' && this.world.over) this.play(this.daily);
    };
    root.addEventListener('pointerdown', () => { this.audio.unlock(); root.focus(); });
    window.addEventListener('blur', () => this.autoPause());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.autoPause(); });

    this.world = new Runner(1);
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
    this.audio.setMusic(o.music);
    storage.setJSON(OPTIONS_KEY, o);
  }

  /** 오늘 데일리 기록 (날짜가 바뀌면 비운다). */
  private today(): DailyRec {
    const date = todayKey();
    if (this.dailyRec.date !== date) this.dailyRec = { date, best: 0, runs: 0 };
    return this.dailyRec;
  }

  play(daily = this.daily): void {
    this.daily = daily;
    const seed = daily ? dailySeed() : this.nextSeed ?? 1 + Math.floor(Math.random() * 1e9);
    this.world = new Runner(seed);
    this.view.setWorld(this.world);
    this.hud.reset();
    this.hud.show(true);
    this.menus.hideAll();
    this.input.clear();
    this.touch.reset();
    this.state = 'playing';
    this.loop.resetClock();
    this.root.focus();
  }

  private toMenu(): void {
    this.state = 'menu';
    this.hud.show(false);
    this.menus.showStart(this.records, this.today().best);
  }

  private pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.clear();
    this.touch.reset();
    this.menus.showPause(true);
    this.audio.suspend();
  }

  private autoPause(): void {
    this.input.clear();
    this.touch.reset();
    this.pause();
  }

  private resume(): void {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.input.clear();
    this.touch.reset();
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
    const [tx, tz] = this.touch.moveVector();
    if (tx || tz) { mx = tx; mz = tz; }
    const a = i.latestPressedCube();
    const cube = this.touch.takeCube() ?? (a ? CUBE_OF[a] ?? null : null);
    return { moveX: mx, moveZ: mz, jumpPressed: false, cube };
  }

  private step(dt: number): void {
    if (this.state === 'menu') {
      // 메뉴 뒤에서는 큐브가 혼자 굴러간다 (위험 없이 보기만).
      if (!this.world.alive || this.world.rows > 400 || !this.world.rider.attached) { this.world = new Runner(1); this.view.setWorld(this.world); }
      // 메뉴 뒤 화면: 경로를 따라 굴리고 캐릭터는 가운데에 세워 둔다.
      const w = this.world;
      w.danger = false;
      let cube: CubeCmd | null = null;
      this.attract -= dt;
      if (!w.cube.busy && this.attract <= 0) {
        this.attract = 1.1;
        const want = w.track.pathLane(w.cube.row + 1);
        cube = want !== w.cube.lane ? (want < w.cube.lane ? 'left' : 'right') : 'forward';
      }
      const r = w.rider;
      r.u = r.v = r.vu = r.vv = 0;
      const top = w.cube.surfaceAt(w.cube.pos.x, w.cube.pos.z);
      if (top !== null && r.y < top) { r.y = top; r.vh = 0; r.grounded = true; }
      w.flames.length = 0;
      w.step(dt, { ...NO_INPUT, cube });
      w.events.length = 0;
      return;
    }
    if (this.state !== 'playing') return;
    const inp = this.readInput();
    this.input.consume();
    this.world.step(dt, inp);
    for (const e of this.world.events) this.onEvent(e);
    this.world.events.length = 0;
  }

  private onEvent(e: SimEvent): void {
    const fx = this.view.effects;
    switch (e.type) {
      case 'settle':
        if (e.move === 'roll') {
          this.audio.play('thud');
          this.view.addShake(0.08);
          fx.burst(e.x, 0.1, e.z, 10, 0xffb36b, 3, { up: 0.6, life: 0.4, size: 0.12 });
        } else this.audio.play('yaw');
        break;
      case 'face':
        if (e.kind !== 'normal') this.audio.play('boost');
        break;
      case 'jump':
        this.audio.play('jump');
        fx.burst(e.x, e.y, e.z, 4, 0xffffff, 1.2, { up: 0.4, life: 0.25 });
        break;
      case 'land':
        if (e.speed > 4) this.audio.play('land', Math.min(1, e.speed / 12));
        break;
      case 'gem':
        this.audio.play('gem');
        fx.burst(e.x, e.y, e.z, 14, 0x7ff3ff, 2.5, { up: 1, gravity: 3 });
        break;
      case 'death':
        this.audio.play('death');
        this.view.addShake(0.2);
        fx.burst(e.x, Math.max(e.y, 0.5), e.z, 22, 0xff4422, 3.5, { up: 1.2 });
        this.hud.toast(DEATH_TEXT[e.cause] ?? '', 1.1);
        break;
      case 'gameOver':
        this.onGameOver();
        break;
      default:
        break;
    }
  }

  /** 공유 텍스트: 게임 이름(데일리면 날짜), 점수, 소개 페이지 링크. */
  private shareText(): string {
    const w = this.world;
    const tag = this.daily ? ` · Daily ${dailyLabel(this.today().date)}` : '';
    return `SIXFOLD${tag}\nScore ${w.score} · ${w.rows} m\n${new URL('..', location.href).href}`;
  }

  private onGameOver(): void {
    this.state = 'over';
    const w = this.world;
    if (this.daily) {
      const d = this.today();
      const newBest = w.score > d.best;
      this.dailyRec = { date: d.date, best: Math.max(d.best, w.score), runs: d.runs + 1 };
      storage.setJSON(DAILY_KEY, this.dailyRec);
      this.hud.show(false);
      this.menus.showOver({ score: w.score, rows: w.rows, gems: w.gemCount, best: this.dailyRec.best, newBest, daily: dailyLabel(d.date) });
      return;
    }
    const newBest = w.score > this.records.best;
    this.records = {
      best: Math.max(this.records.best, w.score),
      bestGems: Math.max(this.records.bestGems, w.gemCount),
      runs: this.records.runs + 1,
    };
    storage.setJSON(RECORDS_KEY, this.records);
    this.hud.show(false);
    this.menus.showOver({ score: w.score, rows: w.rows, gems: w.gemCount, best: this.records.best, newBest });
  }

  private render(alpha: number, dt: number): void {
    if (this.state === 'playing') this.hud.update(this.world, this.daily ? this.today().best : this.records.best, dt);
    this.view.render(this.state === 'paused' ? 1 : alpha, this.state === 'paused' ? 0 : dt);
    this.fps.frames++;
    this.fps.time += dt;
    if (this.fps.time >= 1) {
      this.fps.value = this.fps.frames / this.fps.time;
      this.fps.frames = 0;
      this.fps.time = 0;
    }
  }

  /** 자동 브라우저 테스트용 읽기 전용 상태. */
  debug() {
    const w = this.world;
    return {
      state: this.state,
      seed: w.seed,
      alive: w.alive,
      over: w.over,
      cause: w.cause,
      score: w.score,
      rows: w.rows,
      gems: w.gemCount,
      cube: { row: w.cube.row, lane: w.cube.lane, state: w.cube.state, mode: w.cube.mode, top: w.topKind, label: FACE_INFO[w.topKind].label },
      rider: { u: w.rider.u, v: w.rider.v, h: w.rider.h, x: w.rider.world.x, y: w.rider.world.y, z: w.rider.world.z, attached: w.rider.attached },
      hazards: { flames: w.flames.length, gems: w.gems.length },
      collapse: w.collapse,
      ticks: w.ticks,
      drawCalls: this.view.drawCalls,
      fps: this.fps.value,
      canvas: { w: this.view.renderer.domElement.width, h: this.view.renderer.domElement.height },
      records: this.records,
      daily: this.daily,
      dailyRec: this.dailyRec,
    };
  }
}

const root = document.getElementById('app')!;
const game = new Game(root);
(window as unknown as { __sixfold: unknown }).__sixfold = {
  debug: () => game.debug(),
  play: (seed?: number) => { game.nextSeed = seed ?? null; game.play(false); },
  daily: () => game.play(true),
  world: () => (game as unknown as { world: Runner }).world,
};
