// Start / pause / clear / options overlays (plain DOM).
import { formatTime } from './hud';

export interface Options {
  shake: boolean;
  lowQuality: boolean;
  volume: number;
}

export interface RecordEntry {
  best: number;
  gems: number;
  clears: number;
}

export interface MenuHandlers {
  playBase(): void;
  playSeed(seed: number): void;
  resume(): void;
  restartCheckpoint(): void;
  restartCourse(): void;
  toMenu(): void;
  optionsChanged(o: Options): void;
  click(): void;
}

function h(tag: string, attrs: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}

function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = h('button', { class: `btn ${cls}`, type: 'button' }, label) as HTMLButtonElement;
  b.addEventListener('click', onClick);
  return b;
}

export class Menus {
  private start: HTMLElement;
  private pause: HTMLElement;
  private clear: HTMLElement;
  private seedInput: HTMLInputElement;
  private recordsBox: HTMLElement;
  private clearBody: HTMLElement;
  private clearButtons: HTMLElement;
  private storageNote: HTMLElement;
  private optionBoxes: HTMLElement[] = [];

  constructor(parent: HTMLElement, private readonly hd: MenuHandlers, private options: Options) {
    // Start menu.
    this.seedInput = h('input', { type: 'number', min: '1', max: '999999', value: String(1 + Math.floor(Math.random() * 9999)), class: 'seed', 'aria-label': '시드' }) as HTMLInputElement;
    this.recordsBox = h('div', { class: 'records' });
    this.storageNote = h('div', { class: 'note' });
    this.start = h('div', { class: 'overlay start' },
      h('div', { class: 'panel' },
        h('h1', {}, 'SIXFOLD'),
        h('p', { class: 'sub' }, '캐릭터는 달리고, 큐브는 구른다. 여섯 면을 읽고 두 손으로 동시에.'),
        h('div', { class: 'row' }, button('기본 코스', () => { hd.click(); hd.playBase(); }, 'primary')),
        h('div', { class: 'row' },
          this.seedInput,
          button('🎲', () => { hd.click(); this.seedInput.value = String(1 + Math.floor(Math.random() * 99999)); }, 'small'),
          button('시드 코스', () => { hd.click(); hd.playSeed(this.seed()); })),
        this.controlsHelp(),
        this.optionsBox(),
        this.recordsBox,
        this.storageNote));
    // Pause menu.
    this.pause = h('div', { class: 'overlay pause hidden' },
      h('div', { class: 'panel' },
        h('h2', {}, '일시정지'),
        h('div', { class: 'col' },
          button('계속하기 (Esc)', () => { hd.click(); hd.resume(); }, 'primary'),
          button('체크포인트에서 재시작 (R)', () => { hd.click(); hd.restartCheckpoint(); }),
          button('처음부터 다시', () => { hd.click(); hd.restartCourse(); }),
          button('메인 메뉴', () => { hd.click(); hd.toMenu(); })),
        this.optionsBox(),
        this.controlsHelp()));
    // Clear screen.
    this.clearBody = h('div', { class: 'clear-body' });
    this.clearButtons = h('div', { class: 'col' });
    this.clear = h('div', { class: 'overlay clear hidden' },
      h('div', { class: 'panel' }, h('h2', {}, '클리어!'), this.clearBody, this.clearButtons));
    parent.append(this.start, this.pause, this.clear);
  }

  private seed(): number {
    const v = Math.floor(Number(this.seedInput.value));
    return Number.isFinite(v) && v > 0 ? v : 1;
  }

  private controlsHelp(): HTMLElement {
    const rows: [string, string][] = [
      ['WASD', '캐릭터 이동'], ['Space', '점프'], ['방향키', '큐브 굴리기'],
      ['Q / E', '큐브 제자리 좌/우 회전'], ['R', '체크포인트 재시작'], ['Esc', '일시정지'],
    ];
    return h('div', { class: 'controls' }, ...rows.map(([k, v]) => h('div', {}, h('kbd', {}, k), ' ', v)));
  }

  private optionsBox(): HTMLElement {
    const shake = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const low = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const vol = h('input', { type: 'range', min: '0', max: '1', step: '0.05' }) as HTMLInputElement;
    const sync = () => {
      shake.checked = this.options.shake;
      low.checked = this.options.lowQuality;
      vol.value = String(this.options.volume);
    };
    const changed = () => {
      this.options = { shake: shake.checked, lowQuality: low.checked, volume: Number(vol.value) };
      this.hd.optionsChanged(this.options);
      this.optionBoxes.forEach((b) => (b as HTMLElement & { sync?: () => void }).sync?.());
    };
    shake.addEventListener('change', changed);
    low.addEventListener('change', changed);
    vol.addEventListener('input', changed);
    const box = h('div', { class: 'options' },
      h('label', {}, shake, ' 카메라 흔들림'),
      h('label', {}, low, ' 저품질 (그림자 끄기)'),
      h('label', {}, '볼륨 ', vol)) as HTMLElement & { sync?: () => void };
    box.sync = sync;
    sync();
    this.optionBoxes.push(box);
    return box;
  }

  showStart(records: Record<string, RecordEntry>, persistent: boolean): void {
    this.recordsBox.replaceChildren(h('h3', {}, '기록'));
    const entries = Object.entries(records).sort((a, b) => (a[0] === 'base' ? -1 : b[0] === 'base' ? 1 : a[0].localeCompare(b[0])));
    if (!entries.length) this.recordsBox.append(h('div', { class: 'muted' }, '아직 기록이 없습니다.'));
    for (const [id, r] of entries.slice(0, 8)) {
      const name = id === 'base' ? '기본 코스' : id.replace('seed-', '시드 ');
      this.recordsBox.append(h('div', { class: 'rec' }, h('span', {}, name), h('span', {}, `${formatTime(r.best)} · ◆${r.gems} · ${r.clears}회`)));
    }
    this.storageNote.textContent = persistent ? '' : '브라우저 저장소를 사용할 수 없어 기록은 이 세션에만 유지됩니다.';
    this.start.classList.remove('hidden');
    this.pause.classList.add('hidden');
    this.clear.classList.add('hidden');
  }

  showPause(on: boolean): void {
    this.pause.classList.toggle('hidden', !on);
  }

  showClear(info: { time: number; gems: number; totalGems: number; best: number; newRecord: boolean; deaths: number; seed: number | null }): void {
    this.clearBody.replaceChildren(
      h('div', { class: 'big-time' }, formatTime(info.time)),
      h('div', {}, info.newRecord ? '🏆 새 기록!' : `최고 기록 ${formatTime(info.best)}`),
      h('div', { class: 'muted' }, `수집 ◆ ${info.gems}/${info.totalGems} · 낙사 ${info.deaths}회`),
    );
    const btns = [button('다시 도전', () => { this.hd.click(); this.hd.restartCourse(); }, 'primary')];
    if (info.seed !== null) btns.push(button('다음 시드', () => { this.hd.click(); this.hd.playSeed(info.seed! + 1); }));
    btns.push(button('메인 메뉴', () => { this.hd.click(); this.hd.toMenu(); }));
    this.clearButtons.replaceChildren(...btns);
    this.clear.classList.remove('hidden');
  }

  hideAll(): void {
    this.start.classList.add('hidden');
    this.pause.classList.add('hidden');
    this.clear.classList.add('hidden');
  }
}
