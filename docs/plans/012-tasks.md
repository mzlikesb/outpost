# 012 — 작업 목록

- 상태: 머지됨(012-1 #170, 012-2 #171, 012-3a #172, 012-3b #174, 012-4 #176, 릴리스 #180).

플랜: `docs/plans/012-base-expansion.md`. 플랜 리뷰가 3턴을 채웠다(`2bec39b` → `756cbd1` → `3088320`). 3턴째 neon 지적(`3088320`)은 플랜을 다시 고치지 않고 여기에 넣는다. **아래 R 항목이 플랜 본문보다 우선한다.**

## R. 플랜 리뷰 3턴 뒤 반영 (neon `3088320`)

### R1. `lastSeenAt`은 실제로 받은 서버 시각까지만 (D.3)

- `lastSeenAt`은 "추정 현재 서버 시각"이 아니라 **마지막으로 받아 적용한 메시지의 `serverNow`**로만 전진한다. 그래서 화면 복귀(`visible`) 직후, 재연결 스냅샷이나 밀린 `placed`가 오기 전에 앞질러 갱신되지 않는다.
- `visible`로 바뀐 직후에는 전진시키지 않는다. 그 뒤 첫 스냅샷 또는 첫 메시지를 적용하면서 비교하고 그 뒤에 갱신한다.
- hidden이 되는 순간의 갱신은 "직전까지 보고 있었을 때" 한 번이다(D.3의 조건 문구를 이 뜻으로 읽는다).
- 테스트: 백그라운드 동안 남이 지음 → `visible` → 스냅샷 순서로 와도 `새로`가 뜬다. `visible`과 스냅샷 순서가 바뀌어도 같은 결과.

### R2. 012-2 렌더링 검증 방법

- 012-2(`BUILD_ENABLED=false`)의 배치 모듈 그리기는 **로컬에서 검증**한다. `wrangler dev`의 로컬 DO에 테스트 전용 시드 경로(개발 환경에서만, production·Preview에서는 거절)로 `placed`를 넣거나, 클라이언트 단위·스냅샷 테스트로 스냅샷 → 장면 반영을 확인한다. 어느 쪽인지는 개발 리드가 정하고, Preview에서 외부 주입은 하지 않는다.
- 012-2 PR 본문에 검증 방법과 로컬 스크린샷을 남긴다. Preview에서의 실제 배치 검증은 012-3에서 한다.

### R3. 건설 시점 프레이밍의 가로 경계와 펼친 트레이

- C.2의 프레이밍 조건에 **가로 경계**를 더한다. 링 좌우 끝 칸, 그 칸의 고스트 반경 44px, 바깥으로 뒤집힌 [짓기]·[취소] 칩이 화면 안에 있어야 한다.
- 세로 조건의 아래쪽 기준은 취소 띠가 아니라 **고스트를 놓은 뒤 다시 펼쳐진 트레이 높이**다. 링 최하단 칸의 고스트 영역과 칩이 펼친 트레이와 겹치지 않는다.
- 이 조건을 390x844, 390x664 + 하단 safe-area 34px, 1280x800에서 만족하도록, **건설 시점은 평소 시점과 거리·기울기를 다르게 둘 수 있다**(neon 질문 1). 세 뷰포트 모두에서 해가 있는지를 순수 함수 테스트로 확인하고, 해가 없으면 개발 리드가 멈추고 기획에 알린다.

### R4. 012-3 나누기

- 012-3(건설·철거 UI)을 둘로 나눈다. 012-3a는 시점·트레이·끌기(C.1~C.4)이고 `BUILD_ENABLED=false`를 유지한다. 012-3b는 응답 대기·철거·활성화(C.5~C.8)이고 여기서 `BUILD_ENABLED=true`로 바꾼다. D.1(착지 연출)은 012-4로 옮긴다. PR 하나는 코드 800줄 목표를 지킨다.

### R5. 응답 대기 예외 경로

- 응답을 기다리는 중 `incompatible` 스냅샷이 오면 대기 고스트와 잠금을 푼다.
- 기다리는 중 건설을 닫았다가 다시 열어도, 앞선 `reqId`의 응답이 오기 전까지는 트레이와 [짓기] 잠금을 유지한다(`pendingReqId`를 덮어쓰지 않는다).
- `buildRejected(invalid)`를 받으면 "지금은 지을 수 없어요" 문구를 띄운다. 012-3에서 012-2로 롤백하면 이 응답이 오므로, 버튼만 되살려 고장처럼 보이지 않게 한다.

### R6. 조작 세부

- 트레이 타일을 6px 미만으로 짧게 탭하면 `끌어서 놓아요` 힌트를 띄운다.
- 다시 끌기(C.4) 중에도 지을 수 있는 칸 표시를 띄운다.
- 다시 끌기 판정(반경 44px)에서 [짓기]·[취소] 칩 위에서 시작한 터치는 제외한다.

### R7. `reqId` 생성

- 클라이언트는 `reqId`를 12~16자 난수(`crypto.getRandomValues`)로 만든다. 서버의 형식 검사(1~16자)는 그대로다.

### R8. 부품 조각과의 이격

- 지을 수 있는 칸 표(A.2)와 `PART_SPOTS`·기본 모듈·바위 사이 이격 거리를 상수로 적는다. 배치 모듈의 탭 상자와 부품 조각의 탭 상자가 어느 칸에서도 겹치지 않는다는 것을 테스트로 고정한다(neon 질문 2). 겹치는 칸은 표에서 뺀다. 상한 9를 지킬 수 있는지도 다시 계산한다(A.5).

## 작업 (개발 리드가 채운다)

| #   | PR     | 작업 | 테스트 | 인터페이스(노출/사용) | 완료 조건 | 상태 |
| --- | ------ | ---- | ------ | --------------------- | --------- | ---- |
| 1   | 012-1  | 공용 규칙 `shared/build.ts`: 칸 표 16칸(리터럴), 스냅·간섭(3.1)·`freeCells`·`placeVerdict` 순서, 상한 9, R8 이격 상수(`MODULE/PANEL/ROCK/PART_CLEARANCE`, `PLACED_TAP_HALF`, `PART_TAP_HALF`), `reqId`·`id` 형식, `sanitizePlaced` | `shared/build.test.ts`, `src/scene/buildCells.test.ts`(표를 장면 배치로 재계산, 탭 상자 크기 대조) | 노출: `BUILDABLE_CELLS`·`placeVerdict`·`sanitizePlaced`·`PlacedModule` 등 / 사용: 서버 `state.ts`, 클라이언트(012-2·3) | 전수 탐색: 극대 비간섭 배치 최소 9·최대 11, 겹치는 항목 허용해도 9 미만으로 모든 칸을 막지 못함, 상한 미만 모든 배치에 빈 칸, 모든 칸·종류·부품 자리에서 탭 상자 간격 ≥ 0.5 | 머지됨(#170) |
| 2   | 012-1  | 프로토콜: `PlaceRequest`·`DemolishRequest`·`PlacedMessage`·`DemolishedMessage`·`BuildRejectedMessage`, 스냅샷 `placed`(없거나 목록이 아니면 `[]`, `sanitizePlaced`로 읽음), 파서. `PROTOCOL_VERSION = 3` 유지 | `shared/protocol.test.ts` | 노출: 메시지 타입·`parseServerMessage`·`parseClientMessage` / 사용: `BaseRoom`, 클라이언트(012-2) | 틀린 칸·종류·`reqId`·`id` 버림, 256바이트 제한, 새 메시지 파싱 | 머지됨(#170) |
| 3   | 012-1  | 서버 상태 `worker/state.ts`: `placed` 필드, `withPlacedDefaults`(옛 저장본 `[]`, 잘못된 항목 정리, 쓰기 없음), `place`(멱등 `reqId`·판정·원자적 차감), `demolish`(`gone`·상한 안 환급·정전 중 허용), `BuildOptions.buildEnabled`, 스냅샷 `placed` | `worker/state.test.ts`(경계 8/9/10, 부품 0/1, 창고 4→5·5→5, 정전, 발전기, 꺼짐 양쪽, 다른 전이의 `placed` 보존) | 노출: `place`·`demolish`·`withPlacedDefaults` / 사용: `BaseRoom` | 각 거절에서 상태 불변, 같은 `reqId` 한 번, 꺼짐이면 판정 전 `invalid` | 머지됨(#170) |
| 4   | 012-1  | `BaseRoom`: `BUILD_ENABLED = false`(코드 상수), `place`·`demolish` 처리·저장·브로드캐스트(`mine`은 요청 소켓만), 거절은 요청 소켓에만, `loadState`에 `withPlacedDefaults`, 속도 제한 공유 | `worker/test/base.test.ts`, `worker/rateLimit.test.ts` | 사용: 1·2·3. 테스트는 `runInDurableObject`로 인스턴스의 `buildEnabled`만 켜서 켜진 경로를 돈다 | 꺼짐에서 둘 다 `invalid`·상태 불변, 켜짐에서 같은 칸·마지막 부품·배치 대 수리·동시 철거 경합이 하나만 반영, 옛 저장본 순수 읽기 무쓰기 | 머지됨(#170) |
| 5   | 012-2  | 프로토콜 4(B.10): `PROTOCOL_VERSION = 4`, 판정 함수가 프로토콜을 인자로 받음, 칸 표·상한·종류를 프로토콜에 묶는 고정 테스트(012-1 QA 제안 3). 스토어·동기화: `BaseView.placed`(스냅샷 교체, `placed` 끝에 추가, 중복 id·없는 id·낡은 버전 무변경), `canBuild`·`canDemolish`(`open`·WS 스냅샷·호환, 철거는 그 id가 목록에 있을 때), `selectPlaced`·`selectCanBuild`. 그리기: `src/scene/placed.ts`(칸→월드 변환·받침판 인스턴스), `PlacedModules.tsx`(종류별 공유 지오메트리·복제 재질 1개, 모듈당 1 draw, 그림자 받기만, 육각 받침판 `InstancedMesh` 1개, 정전 어둡게·순차 점등 끝에 일괄 점등 `placedLit`). `BUILD_ENABLED=false` 유지, 짓기 UI·탭 없음. 012-1 QA 제안 2(닿지 않는 `full` 분기) 주석 정리. 렌더 검증은 R2(로컬, 커밋하지 않는 임시 시드) | `shared/protocol.test.ts`(4 양방향·고정 테스트), `src/sync.test.ts`, `src/store.test.ts`, `src/scene/placed.test.ts`, `src/scene/blackout.test.ts`(`placedLit`), `worker/test/base.test.ts`(프로토콜 3 소켓이 열린 채 4 스냅샷을 받고 3 파서로 비호환) | 노출: `canBuild`·`canDemolish`·`selectPlaced`·`selectCanBuild`·`placedTransform`·`plinthInstances`·`placedLit` / 사용: 012-1 타입·파서, 012-3(잠금·목록) | 테스트 선작성 후 통과, 9개 배치 시 `?perf` 장면 드로우콜 ≤ 100, `scripts/snapshot.mjs` 로컬 통과, 로컬 스크린샷(폰·PC, 정전·복구) PR 본문에 | 머지됨(#171) |
| 6   | 012-3a | 건설 시점·트레이·끌기·고스트(C.1~C.4, R3·R6). `BUILD_ENABLED=false` 유지, [짓기]는 그려지되 비활성(전송 없음, 012-3b가 연결). [건설]은 아래 줄 오른쪽(패널이 열리면 숨김), 켜짐 상태가 트레이 닫기를 겸함. 탭 숨김은 고스트·끌기만 지우고 트레이는 둠, 끊김·불일치·패널은 건설을 닫음. 그리기: 칸 표시 `InstancedMesh` 1 + 고스트(모델 1 + 발밑 고리 1), 손가락-고스트 선은 DOM SVG(0 draw) | `src/scene/buildPose.test.ts`(세 뷰포트 × 48 방위각 × 16칸: 고스트 44px 원·칩·발밑·조준 손가락이 HUD·펼친 트레이·취소 띠·좌우 안, 14.5 링 전체, 회전 불변, 잠금), `src/ui/buildGesture.test.ts`(조준 72/0, 6px, 취소 띠 경계, 칩 뒤집기·밀기 경계, 잡기 44px·칩 제외, 상대 이동), `src/ui/build.test.ts`(열기·닫기·정리, 새 끌기 교체·복원, 다시 끌기 마지막 유효 칸, 힌트, 트레이 문구, 사유 문구, `cleanupFor`) | 노출: `buildPose`·`buildScreen`·`buildLocks`(scene), `reduceBuild`·`shownGhost`·`gridShown`·`trayNotice`·`verdictText`·`cleanupFor`, `buildGesture`의 판정 함수 / 사용: `placeVerdict`·`freeCells`·`selectCanBuild`·`selectPlaced`, 012-3b가 [짓기] 전송·응답 대기를 붙임 | 테스트 선작성 후 통과, R3 해가 세 뷰포트 모두 있음, `?perf` 끌기 중 장면 드로우콜 ≤ 100, `scripts/snapshot.mjs` 로컬 통과, 로컬 스크린샷(390x844·390x664·1280x800: 진입, 끌기, 고스트·칩, 다시 끌기, 가장자리 칸) PR 본문에 | 머지됨(#172) |
| 7   | 012-3b | 응답 대기·철거 패널·활성화(C.5~C.8, R5·R7), `BUILD_ENABLED=true`. [짓기] → `place`(reqId 16자 `crypto.getRandomValues`) 한 번, 대기 중 트레이·[짓기]·다시 끌기 잠금, 고스트 반투명·살짝 뜸. 3초 타이머는 `open`인 동안만, 끊기면 멈추고 재연결 스냅샷의 reqId로 판정, `incompatible`이면 조용히 풂, 닫았다 열어도 대기 유지. 답은 토스트(건설 중엔 하단 스택이 트레이·문구 줄 위로, 힌트는 숨김). 배치 모듈 탭 상자 → 패널(이름·`N 전에 지어짐`·철거 1초 홀드), 철거 대기 `gone`·`invalid`·3초·끊김 처리. 평소 시점(#150·#174 12/3): 넓은 화면은 앞줄+좌우 끝 칸, 세로 폰은 맨 앞줄 칸만 맞춤 점에 넣는다(세로 거리는 이전 대비 10% 이내). 012-1 QA 제안 1: **클라이언트는 `place`·`demolish`를 다시 보내지 않는다**(재전송 경로 없음, 리뷰 항목). 012-3a QA 넘김 ①③④⑤ 반영, ②는 짧은 튕김 애니메이션(플레이테스트 뒤 판단) | `src/buildRequest.test.ts`(대기 상태기계 3초·1초 경계, 끊김 정지, 재연결 판정, incompatible, 거절 문구, 철거 문구, reqId 형식·길이), `src/store.test.ts`(전송 한 번·잠금·재오픈 유지·토스트·패널 닫기·칩), `src/feedback.test.ts`(note 토스트), `src/scene/tapPick.test.ts`(배치 모듈 탭), `src/ui/build.test.ts`(`stackPad`), `src/scene/overviewPlaced.test.ts`(PC 앞줄·좌우 끝 칸 화면 안·여백선에 붙음, 폰 맨 앞줄 화면 안·거리 +10% 이내, 뒤쪽 칸 발밑 화면 안, 폰 하늘), `worker/test/base.test.ts`(상수 true, 스위치 없이 짓기, 꺼짐은 롤백 경로) | 노출: `newReqId`·`reducePlace`·`reduceDemolish`·`placeOutcomeText`·`demolishLabel`·`builtAgoText`, 스토어 `sendPlace`·`tickBuild`·`dispatchDemolish`·`pickPlaced`·`selectedPlaced`, `focusPoseAt`, `placedOverviewPoints`, `stackPad` / 사용: 012-2 `canBuild`·`canDemolish`, 012-3a 고스트·트레이 | 테스트 선작성 후 통과, 로컬 `wrangler dev` 두 소켓 경합(같은 칸·마지막 부품·동시 철거) 하나만 반영, 브라우저 짓기·철거 왕복, `scripts/snapshot.mjs` 로컬 통과, 평소 시점 전후 스크린샷 PR 본문에 | 머지됨(#174) |
| 8   | 012-4  | 남의 배치·철거 연출과 내 착지(D.1·D.2), `새로`·`lastSeenAt`(D.3 + R1), 건설 발견 안내(#174 플레이테스트 2차). 연출: 실시간 `placed`·`demolished`(base가 바뀐 것만)마다 `buildFx`에 `land`/`sink` 이벤트(철거는 직전 목록의 모듈 데이터), 스냅샷은 연출 없음. 착지는 `DROP_HEIGHT`에서 중력 낙하 → 스케일 펀치, 철거는 작아지며 가라앉음(변환만, 종류별 공유 재질 유지), 사라진 모듈은 `SINK_MS` 동안 그린 뒤 뺀다. 먼지 `Sparks` 1 + `RingPing` 1(남의 것만, 남의 수리와 같은 색)을 최근 이벤트 칸에 둔다(연출 중에만 +2 draw). 내 착지는 `BUILD_SHAKE_GAIN` 셰이크(수리보다 약하게). 토스트 `누군가 통신탑을 지었어요`/`철거했어요`, 떠 있는 동안 같은 동사는 `통신탑 2개`·`모듈 3개`로 합침(화면 안/밖 판정 없이 항상, 판단은 PR 본문). `lastSeenAt`: 서버 시각, 받아 적용한 메시지 `serverNow`까지만, 연결(`open`·WS 스냅샷·호환; 스냅샷 자체는 호환이면 연결로 봄)+`visible`일 때만 전진(스냅샷·`placed`·1분 틱·hidden·`pagehide`), `visible` 직후는 비교만 하고 전진은 다음 메시지에서. 표식 10초, `내가 없는 동안 N개가 지어졌어요`. `localStorage` try/catch. 안내: 부품 ≥1 + (고장 0 또는 내 수리 직후) + 연결·로드됨 + 건설 닫힘, 지금 토스트가 사라진 뒤 `남은 부품으로 모듈을 지어 보세요` + [건설] 강조, 세션 1회, 스스로 건설을 열면 끝. #175(늦게 온 내 `placed`)는 `결정할 것`이 남아 하지 않음 | `src/seen.test.ts`(R1 순서 3가지·hidden·`pagehide`·끊김·불일치·경계 `placedAt = lastSeenAt`·역행 없음·표식 10초 경계·중복 비교·저장소 실패), `src/buildFx.test.ts`(착지·철거 진행도 경계·단조·할당 없음, 이벤트 보관·`newFx`, 토스트 합치기), `src/buildNudge.test.ts`(부품 0/1, 고장 0/1, 내 수리 직후, 토스트 대기, 건설 열림, 잠금, 1회), `src/scene/shake.test.ts`(약한 셰이크), `src/store.test.ts`(남의/내 배치·철거 이벤트와 토스트, 스냅샷·중복 무연출, 기기 시계 1시간 틀림, 숨김 중 지음 → 보임, 끊김 중 무전진, 안내 1회) | 노출: `reduceSeen`·`initialSeen`·`freshIds`·`isFresh`·`readLastSeen`·`writeLastSeen`, `landPose`·`sinkPose`·`pushBuildFx`·`newFx`·`mergePresence`·`presenceText`, `reduceNudge`·`NUDGE_TEXT`, `BUILD_SHAKE_GAIN`, 스토어 `buildFx`·`buildNews`·`seen`·`initSeen`·`setVisible`·`seenTick`·`pageHide`·`nudge`·`buildNudgeAt` / 사용: 012-2 `selectPlaced`·`selectCanBuild`, 012-3b 토스트(`note`) | 테스트 선작성 후 통과, 로컬 `wrangler dev` 두 컨텍스트로 남의 배치·철거·`새로`(A 닫고 B가 지은 뒤 A 다시 열기)·건설 안내 스크린샷, 연출 중 `?perf` 장면 드로우콜 ≤ 100, `scripts/snapshot.mjs` 로컬 통과, 코드 diff 800줄 이하 | 머지됨(#176) |

R8 재계산(012-1): 지금 배치로 16칸, 부품 자리 탭 상자와의 최소 간격 0.6(기준 0.5)이라 빠지는 칸 없음. 상한 9 유지(가장 작은 극대 배치 9, 가장 큰 배치 11). 부품 조각은 화면에서 손가락 36px 안이면 앞의 모듈보다 우선 잡히므로(`src/scene/tapPick.ts`) 땅 위 겹침만 막는다.
