# 011 — 작업 목록

- 상태: 머지됨(011-1 #142, 011-2 #145).

플랜: `docs/plans/011-perf-budget.md`. 플랜 리뷰가 3턴을 채웠다(`c8c05a6` → `de942d6` → `1982980`). 3턴째 neon 지적(`1982980`)은 플랜을 다시 고치지 않고 여기에 넣는다. **아래 R 항목이 플랜 본문보다 우선한다.**

## R. 플랜 리뷰 3턴 뒤 반영 (neon `1982980`)

### R1. 데스크탑 `up`도 `T` 기준으로

- 데스크탑의 올라가기 기준(threshold 올라가기, floor 해제 `up` 초과, probe 수준)도 `T`에 비례한다. `up = (1000 / T) × 0.97`(60Hz에서 약 58fps, 지금 58과 같다). probe 수준은 지금처럼 down과 up의 중간이다.
- 고정 `THRESHOLDS.desktop`은 쓰지 않는다. 모바일은 `THRESHOLDS.mobile` 그대로다.
- 테스트: 60·120Hz에서 `up`이 느림 경계보다 항상 높다(바로 안팎).

### R2. `T` 추정은 보수적으로

- 데스크탑에서만 추정한다. 모바일은 `T = 60Hz`로 고정한다(모바일은 C.3에서만 `T`를 쓴다).
- 판정은 워밍업(`WARMUP_MS`) 구간에서만 한다. 그 뒤와 탭 복귀 때는 다시 판정하지 않는다.
- 후보 하나가 판정에 들려면, 워밍업 창 전체에서 프레임 간격의 **50% 이상**이 그 후보 주기의 **1.1배 안**에 있어야 한다. 여러 후보가 들면 가장 높은 주사율을 고른다. 75Hz(13.3 ms)는 90Hz 후보(1.1배 = 12.2 ms)에 들지 않아 60으로 남는다.
- 상수(`0.5`, `1.1`)를 `quality.ts` 상단에 두고 경계 안팎을 테스트한다. 75Hz 간격과 60Hz에 몰린 rAF 몇 개가 섞인 경우도 테스트한다.

### R3. 효과 판정 상수는 느림 경계와 맞춘다

- C.3의 `0.93`을 `1 / 1.08`(약 0.926)로 바꾼다. 상수는 하나(`SLOW_RATIO = 1.08`)에서 계산해, 느림 경계와 효과 판정 경계가 어긋나지 않게 한다.
- 테스트: 하향 뒤 평균이 느림 경계를 막 벗어난 값(예: 55.6fps)이면 성공이다.

### R4. 렌더 픽셀 수 식

- 잠금 해제(C.4)에 쓰는 픽셀 수는 `CSS 폭 × CSS 높이 × min(기기 dpr, TOP_DPR)²`다. 기기 dpr이 바뀌어도(모니터를 옮겨도) 같은 식을 쓴다.
- 테스트: 창 축소 25% 경계 안팎, Retina에서 dpr 1 모니터로 옮긴 경우.

### R5. 탭 복귀와 느림 누적

- 탭이 숨겨지거나 다시 보이면 느림 누적(`belowSince`)과 효과 판정을 초기화한다. 복귀 뒤 `RESUME_IGNORE_MS` 동안의 표본은 무시한다(지금 동작이다). 복귀 직후 프레임 지연으로 단계가 잠기지 않는다는 테스트를 넣는다.

### R6. GPU 타이머 경고 판정 창

- "1.5배" 판정은 HUD 갱신 주기(0.5초) 평균으로 한다. 경고는 판정이 2회 연속 맞을 때 켜고, 2회 연속 아닐 때 끈다. "reading..." 3초 규칙도 같은 방식으로 켜고 끈다.

### R7. 기준 해상도 실측

- 011-2 실측(Verification)에 1470x956(Air 기본 배율 풀스크린)을 넣는다. E의 문서 수치는 이 해상도에서 잰 값으로 쓴다.

## 작업 (개발 리드가 채운다)

| #   | PR    | 작업 | 담당 | 파일 | 완료 조건 | 연결 테스트 | 상태 |
| --- | ----- | ---- | ---- | ---- | --------- | ----------- | ---- |
| 1   | 011-1 | A. 데스크탑 stage 0 dpr 2 → 1.5. 사다리 1.5 → 1.25 → 1, 같은 dpr 단계 빼기 규칙 유지. 모바일 dpr·그림자 맵 불변 | 개발 | `src/scene/quality.ts` | `TOP_DPR.desktop = 1.5`. 기기 dpr 2·3·1.5에서 `[1.5, 1.25, 1, 1, 1]`, 1.49는 그대로, 모바일 불변 | `quality.test.ts` buildLadder, `qualityStore.test.ts` dpr | 완료(#142) |
| 2   | 011-1 | B. N8AO `quality="low"`(aoSamples 16, denoiseSamples 4). `halfRes`·`aoRadius`·후처리 축 불변 | 개발 | `src/scene/post/PostStack.tsx` | 프리셋만 바뀐다. 렌더링이라 테스트 없음. 스냅샷·아트 크리틱으로 접지감 확인 | 없음(렌더링) | 완료(#142) |
| 3   | 011-1 | D + R6. GPU 타이머 신뢰 판정: HUD 갱신(0.5초)마다 "reading..."이 마지막 값 뒤 3초 초과, 또는 GPU ms > 프레임 간격 × 1.5면 맞음. 2회 연속 맞으면 켜고 2회 연속 아니면 끈다. 타이머 없는 기기는 경고 없음. QA 반영: 마지막 값 뒤 3초 이하의 "reading..." 갱신은 중립(연속 횟수 유지), 갱신 간격이 1.5초를 넘으면(탭 숨김) 처음부터 | 개발 | 새 `src/scene/gpuTrust.ts`(순수 상태기계) | `GPU_READING_STALE_MS`·`GPU_OVER_INTERVAL`·`GPU_WARN_STREAK` 상수, `initialGpuTrust(now)`, `stepGpuTrust(state, sample)` | `gpuTrust.test.ts`(3초·1.5배 바로 안팎, 2회 연속 켜짐·꺼짐, 연속 끊김) | 완료(#142) |
| 4   | 011-1 | D. HUD GPU 줄 밑에 "GPU 타이머 부정확 — 끄고 켜서 비교", 요약 복사에 `GPU timer warning: on/off`. 경고 중 GPU 값에 `(부정확)` 표시 | 개발 | `src/scene/perfSummary.ts`, `src/scene/PerfHud.tsx` | `describeGpu(gpu, supported, warn)`가 GPU 줄 바로 밑에 경고를 넣는다. `PerfSnapshot.gpuWarn`. HUD는 갱신마다 `stepGpuTrust`를 부른다. `?perf`에서만, 일반 세션은 타이머를 만들지 않는다(지금 그대로) | `perfSummary.test.ts` 경고 절 | 완료(#142) |
| 5   | 011-1 | M2 Air 실GPU 측정: Preview `pr-N`, 사다리 stopped, 1470x956·1512x982·1710x1112(dpr 2), 기본 설정 ms/frame 3회 중앙값, #134·#140 표와 비교. 번들 증가량 | 개발 리드 | PR 본문 | 측정 표가 PR 본문 성능 예산 절에 있다 | 없음 | 완료(#142) |
| 6   | 011-2 | C.1 + R2. `T` 추정: 데스크탑만, 워밍업 창에서만. 후보 90·120·144Hz, 간격 50% 이상이 1.1배 안. 여럿이면 가장 높은 주사율. 모바일 `T = 60Hz` 고정 | 개발 | `src/scene/quality.ts`(`RefreshTally`), `qualityLoop.ts`, `QualityController.tsx` | 상수 상단. 75Hz → 60, 60Hz에 몰린 rAF 섞임, 33 ms 간격만이면 60. 워밍업이 끝난 첫 tick(그 tick의 표본 전)에 `close()`로 한 번만 정하고 `target` 이벤트로 상태에 넣는다. 그 뒤·탭 복귀 때 재판정 없음 | `quality.test.ts` RefreshTally(1.1·50% 경계 안팎), `qualityLoop.test.ts`(120Hz 워밍업, 한 번만 판정, 모바일 60 고정) | 완료(#145) |
| 7   | 011-2 | C.2 + R1. 데스크탑 느림 `T × 1.08`(`SLOW_RATIO`), 올라가기 `up = (1000 / T) × 0.97`(`UP_RATIO`), probe는 중간. 모바일 `MOBILE_THRESHOLDS`(27/45) 그대로 | 개발 | `src/scene/quality.ts`(`thresholdsFor`) | `THRESHOLDS` 삭제. `stepQuality(s, e, ladder, tier)`가 `thresholdsFor(tier, s.frameMs)`로 판단 | 60·90·120·144Hz에서 `up` > 느림 경계, `T × 1.08` 바로 안팎, 120Hz 111/112fps, 모바일 40fps 느림 아님·27/26.99 | 완료(#145) |
| 8   | 011-2 | C.3 + R3. 효과 판정 `min(직전 × DROP_GAIN, settle)`, `settle = (1000 / T) / SLOW_RATIO`(모바일 포함). 실패면 되돌리고 floor | 개발 | `src/scene/quality.ts` | 52 → 55.6 성공·55.5 실패, 30 → 33.01 성공·32.99 실패, 30Hz 제한 되돌림·floor | `quality.test.ts` | 완료(#145) |
| 9   | 011-2 | C.4 + R4·R5. 느려서 내려와 효과가 확인된(keep) dpr 단계(`ladder.dpr[from] > ladder.dpr[to]`)를 `locks`에 넣는다. forced·되돌린 하향·지오메트리 단계(2→3)는 잠그지 않는다. 바로 위 단계가 잠겨 있으면 올라가기 타이머(above·calm)를 돌리지 않는다. 표본의 렌더 픽셀(`renderPixels`)이 잠금 때의 75% 이하면 그 잠금 해제. override가 잠금을 지운다. 탭 숨김/복귀 때 `belowSince`·`dropCheck` 초기화 | 개발 | `src/scene/quality.ts`, `qualityLoop.ts`(`pixels` 의존), `QualityController.tsx`(캔버스 CSS 크기 × 기기 dpr) | 잠긴 단계로 안 올라감, 25% 경계 안팎(정확히 75%는 해제, +1픽셀은 유지), 1710 → 1470 해제·1512 유지, Retina → dpr 1 모니터 해제 | `quality.test.ts`, `qualityPost.test.ts`, `qualityLoop.test.ts` | 완료(#145) |
| 9b  | 011-2 | `?perf` 표시: `describeLadder`에 `target: T …`·`locks: …` 줄, 결정 로그에 `target`·`unlock` 종류와 1자리 소수 기준값(`fps 40<55.6`) | 개발 | `src/scene/qualityReason.ts`, `perfSummary.ts` | `explainStep(prev, next, e, tier, t)` | `qualityReason.test.ts`, `perfSummary.test.ts` | 완료(#145) |
| 10  | 011-2 | 실측(R7: 1470x956 포함, 사다리 running 5분 관찰, 폰 에뮬 회귀) + E 문서(`AGENTS.md` 성능 예산 절, 실측 뒤) | 개발 리드·기획 | PR 본문, `AGENTS.md` | Verification 항목이 PR 본문에 있다 | 없음 | 완료(#145) |
| 11  | 011-2 | QA 반려(#145) 반영: dpr 잠금은 데스크탑만(모바일은 C.3만). 데스크탑 느림·효과 판정은 2초 창의 프레임 간격을 각각 `min(간격, 2T)`로 잘라 낸 **clamp 평균**(`DESKTOP_CLAMP = 2`, `FpsMeter.clampedFps`, 표본의 `slowFps`. 중앙값은 vsync로 16.7/33.3 ms가 섞이면 포화를 못 보고, 10% 절사 평균은 양자화에서 실제 경계가 약 51fps가 돼서 바꿨다). 하향 효과 판정은 평균 이득(`fps ≥ 직전 평균 × 1.1`) 또는 clamp 값이 `settle` 이상이면 유지(30fps 아래는 clamp가 양쪽을 30으로 읽으므로), 하향 유지 `DESKTOP_DOWN_HOLD_MS = 3000`(창보다 길게). 모바일은 평균·2초 그대로. 쿨다운 중 탭 숨김은 하향 유지로 보고 데스크탑 dpr 단계 잠금. forced 하향은 효과 판정 없음. `explainStep`은 `Decision[]`(같은 표본의 해제 전부 + 단계 결정). `perfSummary.ts` `import type` 되돌림 | 개발 | `src/scene/quality.ts`, `qualityLoop.ts`, `qualityReason.ts`, `perfSummary.ts` | 단발 멈춤 200·300·500·1000 ms와 200 ms 5·10·14개 겹침(150 ms 간격)에 하향·잠금 없음. 간격 정확히 2T는 그대로, 2T + 1 ms는 2T로. 고른 54fps 하향, 56.1fps 유지, 55.4fps 지속은 하향·잠금, 55.7fps 유지. 양자화(16.7/33.3 ms만): 33 ms 7.9% 유지·8.1% 하향(경계 60/1.08), 루프에서 7% 유지·8·10·20·30·45% 하향. 폰이 20fps 몇 초 뒤 60fps면 다시 올라감. 30fps 아래 데스크탑 20 → 28fps 유지·21.9 되돌림 | `quality.test.ts`, `qualityLoop.test.ts`, `qualityReason.test.ts` | 완료(#145) |
