// 시작 / 일시정지 / 게임 오버 / 옵션 화면 (일반 DOM).
export interface Options {
  shake: boolean;
  lowQuality: boolean;
  volume: number;
  music: boolean;
}

export interface Records {
  best: number;
  bestGems: number;
  runs: number;
}

export interface MenuHandlers {
  play(): void;
  daily(): void;
  retry(): void;
  /** 결과 텍스트를 클립보드에 복사. 성공하면 true. */
  share(): Promise<boolean>;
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
  private settings: HTMLElement;
  /** 설정 화면을 닫으면 돌아갈 화면. */
  private settingsFrom: HTMLElement | null = null;
  private bestBox: HTMLElement;
  private overBody: HTMLElement;
  private shareBtn: HTMLButtonElement;
  private retryBtn: HTMLButtonElement;
  private shareT = 0;
  private optionBoxes: (HTMLElement & { sync?: () => void })[] = [];

  constructor(parent: HTMLElement, private readonly hd: MenuHandlers, private options: Options) {
    this.bestBox = h('div', { class: 'best' });
    this.start = h('div', { class: 'overlay start' },
      h('div', { class: 'start-box' },
        h('h1', {}, 'SIXFOLD'),
        h('div', { class: 'start-menu' },
          button('Play', () => { hd.click(); hd.play(); }, 'primary'),
          button('Daily', () => { hd.click(); hd.daily(); }),
          button('Settings', () => { hd.click(); this.openSettings(this.start); }),
          this.bestBox)));
    this.settings = h('div', { class: 'overlay settings hidden' },
      h('div', { class: 'panel' },
        h('h2', {}, 'Settings'),
        this.optionsBox(),
        h('div', { class: 'col' }, button('Back', () => { hd.click(); this.closeSettings(); }, 'primary'))));
    this.pause = h('div', { class: 'overlay pause hidden' },
      h('div', { class: 'panel' },
        h('h2', {}, 'Paused'),
        h('div', { class: 'col' },
          button('Resume', () => { hd.click(); hd.resume(); }, 'primary'),
          button('Restart', () => { hd.click(); hd.retry(); }),
          button('Settings', () => { hd.click(); this.openSettings(this.pause); }),
          button('Menu', () => { hd.click(); hd.toMenu(); }))));
    this.overBody = h('div', { class: 'over-body' });
    this.shareBtn = button('Share', async () => {
      hd.click();
      const ok = await hd.share();
      this.shareBtn.textContent = ok ? 'Copied' : 'Could not copy';
      clearTimeout(this.shareT);
      this.shareT = window.setTimeout(() => { this.shareBtn.textContent = 'Share'; }, 1500);
    });
    this.retryBtn = button('Retry', () => { hd.click(); hd.retry(); }, 'primary');
    this.over = h('div', { class: 'overlay over hidden' },
      h('div', { class: 'panel' },
        h('h2', {}, 'Game Over'),
        this.overBody,
        h('div', { class: 'col' },
          this.retryBtn,
          this.shareBtn,
          button('Menu', () => { hd.click(); hd.toMenu(); }))));
    parent.append(this.start, this.pause, this.over, this.settings);
  }

  private openSettings(from: HTMLElement): void {
    this.settingsFrom = from;
    from.classList.add('hidden');
    this.settings.classList.remove('hidden');
  }

  private closeSettings(): void {
    this.settings.classList.add('hidden');
    this.settingsFrom?.classList.remove('hidden');
    this.settingsFrom = null;
  }

  /** 설정 화면이 열려 있으면 닫고 true. */
  backFromSettings(): boolean {
    if (this.settings.classList.contains('hidden')) return false;
    this.closeSettings();
    return true;
  }

  private optionsBox(): HTMLElement {
    const shake = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const low = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const music = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const vol = h('input', { type: 'range', min: '0', max: '1', step: '0.05' }) as HTMLInputElement;
    const fill = () => vol.style.setProperty('--fill', `${Number(vol.value) * 100}%`);
    const sync = () => {
      shake.checked = this.options.shake;
      low.checked = this.options.lowQuality;
      music.checked = this.options.music;
      vol.value = String(this.options.volume);
      fill();
    };
    const changed = () => {
      this.options = { shake: shake.checked, lowQuality: low.checked, volume: Number(vol.value), music: music.checked };
      this.hd.optionsChanged(this.options);
      this.optionBoxes.forEach((b) => b.sync?.());
    };
    shake.addEventListener('change', changed);
    low.addEventListener('change', changed);
    music.addEventListener('change', changed);
    vol.addEventListener('input', changed);
    const box = h('div', { class: 'options' },
      h('label', {}, shake, 'Camera shake'),
      h('label', {}, low, 'Low quality'),
      h('label', {}, music, 'Music'),
      h('label', {}, 'Volume', vol)) as HTMLElement & { sync?: () => void };
    box.sync = sync;
    sync();
    this.optionBoxes.push(box);
    return box;
  }

  showStart(rec: Records, today = 0): void {
    this.bestBox.replaceChildren();
    if (rec.best > 0) this.bestBox.append(h('span', {}, 'Best'), h('strong', {}, String(rec.best)));
    if (today > 0) this.bestBox.append(h('span', {}, 'Today'), h('strong', {}, String(today)));
    this.start.classList.remove('hidden');
    this.settings.classList.add('hidden');
    this.pause.classList.add('hidden');
    this.over.classList.add('hidden');
  }

  showPause(on: boolean): void {
    this.pause.classList.toggle('hidden', !on);
    if (!on) this.settings.classList.add('hidden');
  }

  showOver(info: { score: number; rows: number; gems: number; best: number; newBest: boolean; daily?: string }): void {
    this.overBody.replaceChildren(
      ...(info.daily ? [h('div', { class: 'over-daily' }, `Daily · ${info.daily}`)] : []),
      h('div', { class: 'big-score' }, String(info.score)),
      h('div', { class: `over-line${info.newBest ? ' new' : ''}` }, info.newBest ? 'New Best' : `Best ${info.best}`),
      h('div', { class: 'over-stats' }, h('span', {}, `${info.rows} m`), h('span', {}, `◆ ${info.gems}`)),
    );
    this.shareBtn.textContent = 'Share';
    // 신기록이면 공유를 눈에 띄게 (자랑하고 싶은 순간)
    this.shareBtn.classList.toggle('primary', info.newBest);
    this.retryBtn.classList.toggle('primary', !info.newBest);
    this.over.classList.remove('hidden');
  }

  hideAll(): void {
    this.start.classList.add('hidden');
    this.settings.classList.add('hidden');
    this.pause.classList.add('hidden');
    this.over.classList.add('hidden');
  }
}
