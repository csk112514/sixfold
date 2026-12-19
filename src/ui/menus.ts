// 시작 / 일시정지 / 게임 오버 / 옵션 화면 (일반 DOM).
export interface Options {
  shake: boolean;
  lowQuality: boolean;
  volume: number;
}

export interface Records {
  best: number;
  bestGems: number;
  runs: number;
}

export interface MenuHandlers {
  play(): void;
  resume(): void;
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
  private over: HTMLElement;
  private bestBox: HTMLElement;
  private overBody: HTMLElement;
  private optionBoxes: (HTMLElement & { sync?: () => void })[] = [];

  constructor(parent: HTMLElement, private readonly hd: MenuHandlers, private options: Options) {
    this.bestBox = h('div', { class: 'best' });
    this.start = h('div', { class: 'overlay start' },
      h('div', { class: 'panel' },
        h('h1', {}, 'SIXFOLD'),
        h('p', { class: 'sub' }, 'The floor is lava. Live on the cube.'),
        h('div', { class: 'row' }, button('Play', () => { hd.click(); hd.play(); }, 'primary')),
        this.bestBox,
        this.controlsHelp(),
        this.optionsBox()));
    this.pause = h('div', { class: 'overlay pause hidden' },
      h('div', { class: 'panel' },
        h('h2', {}, 'Paused'),
        h('div', { class: 'col' },
          button('Resume', () => { hd.click(); hd.resume(); }, 'primary'),
          button('Restart', () => { hd.click(); hd.play(); }),
          button('Main Menu', () => { hd.click(); hd.toMenu(); })),
        this.optionsBox(),
        this.controlsHelp()));
    this.overBody = h('div', { class: 'over-body' });
    this.over = h('div', { class: 'overlay over hidden' },
      h('div', { class: 'panel' },
        h('h2', {}, 'Game Over'),
        this.overBody,
        h('div', { class: 'col' },
          button('Retry', () => { hd.click(); hd.play(); }, 'primary'),
          button('Main Menu', () => { hd.click(); hd.toMenu(); }))));
    parent.append(this.start, this.pause, this.over);
  }

  private controlsHelp(): HTMLElement {
    const rows: [string, string][] = [
      ['WASD', 'Move'], ['Space', 'Jump'], ['← →', 'Roll sideways'],
      ['↑', 'Roll forward'], ['Q / E', 'Turn cube'], ['Esc', 'Pause'],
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
      this.optionBoxes.forEach((b) => b.sync?.());
    };
    shake.addEventListener('change', changed);
    low.addEventListener('change', changed);
    vol.addEventListener('input', changed);
    const box = h('div', { class: 'options' },
      h('label', {}, shake, ' Camera shake'),
      h('label', {}, low, ' Low quality'),
      h('label', {}, 'Volume ', vol)) as HTMLElement & { sync?: () => void };
    box.sync = sync;
    sync();
    this.optionBoxes.push(box);
    return box;
  }

  showStart(rec: Records): void {
    this.bestBox.replaceChildren();
    if (rec.best > 0) this.bestBox.append(h('span', {}, 'Best'), h('strong', {}, String(rec.best)));
    this.start.classList.remove('hidden');
    this.pause.classList.add('hidden');
    this.over.classList.add('hidden');
  }

  showPause(on: boolean): void {
    this.pause.classList.toggle('hidden', !on);
  }

  showOver(info: { score: number; rows: number; gems: number; best: number; newBest: boolean }): void {
    this.overBody.replaceChildren(
      h('div', { class: 'big-score' }, String(info.score)),
      h('div', { class: 'over-line' }, info.newBest ? 'New Best!' : `Best ${info.best}`),
      h('div', { class: 'over-stats' }, h('span', {}, `${info.rows} m`), h('span', {}, `◆ ${info.gems}`)),
    );
    this.over.classList.remove('hidden');
  }

  hideAll(): void {
    this.start.classList.add('hidden');
    this.pause.classList.add('hidden');
    this.over.classList.add('hidden');
  }
}
