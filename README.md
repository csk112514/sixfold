# SIXFOLD

바닥은 전부 용암. 큰 큐브 윗면에서만 살아남는 3D 엔드리스 러너(템플런 느낌).
큐브는 저절로 앞으로 굴러가며 점점 빨라지고, 플레이어는 큐브를 옆으로 굴려 길의 구멍을 피하면서
윗면 위 캐릭터로 불덩이와 불길을 피한다. Three.js + TypeScript + Vite, 외부 에셋/CDN/서버 API 없음.

## 실행

```bash
npm ci            # 잠금 파일 기준 설치 (.npmrc 에 legacy-peer-deps=true 포함)
npm run dev       # 개발 서버
npm run build     # tsc 타입 검사 + dist/ 생성
npm run preview   # dist/ 미리보기
npm test          # 단위·시뮬레이션 테스트 (vitest, 자동 플레이 봇 포함)
npm run test:e2e  # 실제 브라우저 검증 (먼저 npm run build). Chrome 경로: 인자 또는 CHROME_PATH
```

## 배포

`dist/` 폴더 전체를 아무 정적 호스팅의 하위 경로에 올리면 됩니다 (Vite `base: './'`, iframe 가능).
oddlemma.com 에서는 `public/sixfold/play/` 에 들어갑니다.

## 규칙

- 길: 폭 3칸, 좌우로 한 칸씩 비껴 가며 이어지고 안에 구멍이 있다. 큐브가 구멍 칸으로 구르면 용암에 빠진다.
- 큐브: 일정 간격으로 저절로 앞으로 구른다 (줄이 늘수록 빨라짐). ←/→ 옆으로, ↑ 바로 앞으로, Q/E 제자리 회전.
- 캐릭터: 윗면에서 WASD 이동, Space 점프. 윗면 밖으로 나가면 용암.
- 면 효과 (위에 올라온 면): 일반 / 얼음(미끄러짐, 구른 뒤 관성) / 바람(한쪽으로 밀림) / 컨베이어(서 있으면 끌려감)
  / 통통(저절로 튀어 오름, 높이 점프 가능) / 질주(훨씬 빠름). 대놓고 해로운 면은 없고 상황에 따라 방해가 된다.
- 윗면 위험: 불덩이(빨간 고리 자리에 떨어짐), 불길(가장자리에서 깜박인 뒤 면을 쓸고 지나감, 점프로 넘기). 보석은 점수.
- 점수 = 지나간 줄 수 + 보석 × 10. 최고 점수는 localStorage 에 저장.

## 구조

```
src/
  config.ts                 모든 튜닝 값 (길, 속도, 면 효과 세기, 위험 요소 간격)
  core/                     고정 스텝 루프, 입력, 효과음, 저장소 (게임과 무관하게 재사용 가능)
  game/  orientation.ts     24개 방향 = 정수 회전 행렬 + 전이표
         faces.ts           면 효과 데이터
         track.ts           시드 기반 길 생성 (반드시 지나갈 수 있는 경로 보장)
         runcube.ts         큰 큐브: 칸 + 방향, 구르기/회전/낙하 애니메이션, 표면 높이 계산
         runner.ts          한 판 시뮬레이션: 자동 전진, 캐릭터(윗면 좌표), 면 효과, 불덩이/불길/보석, 점수
  render/ scene.ts          용암 셰이더, 인스턴싱 타일, 큐브, 위험 요소, 카메라
          textures.ts       캔버스로 그린 면 아이콘 아틀라스
          effects.ts        파티클 풀
  ui/    hud.ts, menus.ts   HUD (점수, 다음 면 미리보기), 시작/일시정지/게임 오버/옵션
tests/                      vitest + 자동 플레이 봇 + Playwright e2e
```
