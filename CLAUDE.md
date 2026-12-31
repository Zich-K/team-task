# 업무관리 (team-task) — 작업 안내 (새 대화가 먼저 읽는 문서)

공통 원칙(호칭·한국어·질문 수·배포는 요청 시·비밀값·배포 확인 등)은 `..\CLAUDE.md` 에 있다. 여기는 **업무관리에만 해당하는 것**만 적는다.
기준일: 2026-12-31 (마지막 배포 2026-12-31).

## 1. 한 줄 요약 · 목적 · 사용자
- 팀장님 팀(영업추진팀)의 **팀 업무관리 사이트 현대화 + 구글시트 → Supabase 이관.** 2026-10-13 시작. MDD와 별개 프로젝트.
- 예전 구조: `index.html` 한 파일 + Google Apps Script 웹앱(소스 미확인) + 구글시트, 로그인 없음. → 새 구조: React 화면 + Supabase(로그인·DB·메일).
- 사용자: 팀원 + 팀장(=팀장님 본인) + 조회 권한 대표님(경영기획부문). 직책 팀원/팀장/실장(실장·팀장 = 관리 권한)/대표(조회만).
- 기능: 업무(메인 업무·서브 업무), 회의록(결정·할 일 → 업무로), KPI 작성→제출→팀장 승인, 분기 평가(근거 제시·AI 근거), 리포트, 확인 요청, 알림 메일.
- 예전 사이트·구글시트는 **지우지 않고 그대로 둔다** (전환은 별도 확인).

## 2. 폴더 구조
- `src/` 화면 — `App.tsx`(위쪽 탭·상단 바로가기), `pages/`(Admin·Evaluation·ExecRoom(경영기획TASK)·KpiSuggest·Lists·Login·Meetings·MyKpi·Perf·Report), `components/`(GroupList·TaskModal·Requests·OverflowTip·InstallButton 등)
- `src/lib/` — `logic.ts`(예전 사이트의 판단 규칙 그대로: 주차·3주 이상 진행 등, `logic.test.ts` 시험), `store.tsx`(데이터 상태), `backend.ts`(DB 호출), `demo.ts`(예시 화면 가상 데이터), `supabase.ts`(VITE_DW=1 이면 사내 서버 사용), `excel.ts`, `evidence.ts`
- `supabase/migrations/` 0001~0024 DB 구조·권한 (전부 운영 적용 — 0019·0021 은 12/15, 0022 실장·대표 공유는 12/30, 0023·0024 경영기획TASK 메일·대표님 제한은 12/31). 0020·0021(`dw_export`)·0022~0024(`exec_room*`)는 운영 전용이라 team-task-dw 로 가져가지 않음(sync.js `OPS_ONLY`)
- `supabase/functions/` — `meeting-mail`(메일 전부), `register`(첫 비밀번호 만들기), `reset-login`, `ai-evidence`(팀장 전용, ANTHROPIC_API_KEY), `legacy-sync`(시트→DB, **11/16 중지**)
- `scripts/publish-v2.ps1` 게시 스크립트 · `scripts/verify.sql` 시트 대조(이관 검증용)
- `legacy/` 예전 사이트 원본(index.html·install.html) — 보관용
- `public/` 앱 설치(PWA) 파일: manifest.json·sw.js·install.html·아이콘
- `.github/workflows/deploy.yml` — **전환용, 지금은 안 씀** (Pages 소스를 "GitHub Actions"로 바꿔야 동작)
- 브랜치: **`v2` = 개발**(여기서 작업), `main` = 게시용(루트 = 예전 사이트, `v2/` 폴더 = 새 사이트). 로컬 `main` 은 오래돼 있으니 쓰지 않는다(스크립트가 origin/main 기준으로 처리).
- 함께 쓰는 폴더: `..\team-task-dw` = 사내망 보기 전용 사본 서버 (그 폴더의 CLAUDE.md 참고)

## 3. 운영 정보
- **외부망 사이트(팀이 실제 입력하는 곳):** https://zich-k.github.io/team-task/v2/ — GitHub Pages (저장소 github.com/Zich-K/team-task, main 브랜치 `v2/` 폴더)
- **예전 사이트:** https://zich-k.github.io/team-task/ (main 루트 index.html + Apps Script + 구글시트) — 손대지 않음. Apps Script 는 읽기(get*) 호출만.
- **업무관리는 Cloudflare가 아니다.** 공통 문서의 `npm run deploy`/wrangler 는 CRM·MDD 기준 — 여기선 쓰지 않는다.
- **DB:** Supabase 프로젝트 `team-task` (ref `dmoeobuhhtvwggwqjmqo`, 서울, 무료). MDD Supabase와 다른 프로젝트(메일 중계만 MDD 쪽).
  - 예약 작업: 평일 08:30 마감 요약 `due-digest-weekday`, 메일 발송 안전망. 시트 동기화 `legacy-sync-30min` 은 11/16 해제.
- **사내망 사본:** http://apps.computer.co.kr/team-task/ (DW 웹호스팅, 사내망·VPN 전용) — 외부망에서 10분마다 한 방향 복사, **보기 전용**. 코드는 `..\team-task-dw`.
- **배포 절차** (팀장님 "배포해" 후에만):
  1. DB 변경이 있으면 migration 을 운영에 먼저 적용 → 적용 전후 건수 대조
  2. `meeting-mail` 등 함수가 바뀌었으면 배포 → **verify_jwt 값 확인**(meeting-mail 은 true 로 운영) + 시험 발송(kind=test, 팀장님 주소로만)
  3. `powershell -File scripts/publish-v2.ps1` — `/team-task/v2/` 로 빌드 → `%LOCALAPPDATA%\team-task-publish`(origin/main 작업 사본)의 `v2/` 만 교체 → v2 밖 파일이 바뀌면 중단 → main 에 push
  4. 운영에 새 표가 생겼으면 사내 사본도: `dw_export`(운영 함수) + team-task-dw `lib/importer.js` TABLES + 사내 DB 구조 셋 다 반영, 화면은 team-task-dw 에서 다시 빌드해 사내 배포
- **배포 확인:** Pages 반영까지 1~2분. https://zich-k.github.io/team-task/v2/ 의 실제 번들을 Node 스크립트로 받아 이번 변경 문구(한글은 \uXXXX 디코딩)가 들어갔는지 확인 후 보고.
- **비밀값 위치 (값은 출력 금지):** `.env`(Supabase 주소·공개 키), `.env.dwhost`(사내 배포 주소·토큰·사내 DB 접속, gitignore), Supabase Secrets(ANTHROPIC_API_KEY), 운영 DB `private_settings.mail_relay_token`, 사내 DB `dw.server_settings`(복사 열쇠).
- **메일:** `meeting-mail` 함수 하나가 전부 보냄 → **MDD Supabase의 `mail-relay` 함수 경유**(회사 MS365 앱 정보가 MDD에만 있음, noreply@ 발송). 열쇠 = team-task `private_settings.mail_relay_token` ↔ MDD `mdd_mail_relay_clients`(sha256). 회사 밖 주소는 400으로 거절.
  - 대기열 표: `meeting_mails`(회의록) · `task_mails`(업무 배정·확인 요청) · `notice_mails`(남이 내 업무 변경·평가 공개·마감 요약·완료 보고)
  - **메일이 안 온다 → 해당 대기열의 status/error 부터 본다.** 알림 3종 스위치 `notice_mail_on`(11/17 켬, 끄려면 'false').

## 4. 개발·검증 방법
- 개발 서버: `npm run dev` (포트 5180) 또는 preview_start 이름 **"team-task"** (`.claude/launch.json`). **CRM 개발 서버도 5180 — 동시에 띄우지 않는다.**
- 예시 화면(가상 데이터, DB 접근 없음): `http://localhost:5180/team-task/?demo`(팀장) · `?demo&member`(팀원) · `?demo&viewer`(대표). 팀장님 확인은 이 화면 캡처로.
- 점검: `npm test`(vitest) · `npm run typecheck` · `npm run build`. 화면을 바꾸면 **375px 폭으로 전 탭** 확인.
- 운영 DB에서 시험하지 않는다. 사내 DB는 지금 10분마다 통째로 덮어쓰는 사본이라 시험 장소로도 부적합(11/20 엔 복사 전 사내 DB에서 되돌리기 시험을 했었음).
- 사내 사본 데이터 대조: team-task-dw `scripts/data-digest.sql` 을 양쪽에서(timezone UTC, collate "C").
- 함수는 Deno용 JS(`index.js`). 사내 서버는 이를 Node용 `.mjs` 로 변환해 씀(team-task-dw `scripts/sync.js`).

## 5. 화면·용어 스타일
- 메뉴는 **위쪽 탭**(왼쪽 사이드바 아님 — 예전 사이트처럼). 휴대폰도 PC와 똑같이 모든 기능 동작.
- 탭: 대시보드 · 팀원별 업무 · 팀 합본 · 회의록 | 주간 리포트 · 성과 리포트 | 내 KPI(팀장은 "KPI 작성·승인") · KPI 평가(팀원은 "내 평가") | 관리. **경영기획TASK**(옛 실장·대표 공유) 탭은 모두에게 보이지만 내용은 DB 명단(실장·대표)만 봄 — 나머지는 "조회 권한 없음"(12/31). 명단에 있는 대표님은 **경영기획TASK 탭 하나만**(DB 도 0024로 막음). 명단에 없는 조회 권한자는 대시보드·팀원별 업무·팀 합본·회의록·성과 리포트.
- 상단 바로가기(기본 3개: Mega Deal Desk · 재고리스크 위원회 · KPI WEB). 휴대폰에서도 한 줄 유지(최대 5개, 휴대폰은 짧은 이름).
  - 12/17부터 **관리 > 바로가기에서 팀장이 이름·주소를 직접 바꿈**(배포 불필요). 저장값 = `app_settings` 의 `quick_links` 한 줄(DB 구조 변경 없음, 사내 사본에도 그대로 복사). 저장한 적 없으면 `src/lib/quickLinks.ts` 기본값.
  - KPI WEB 기본 주소 http://apps.computer.co.kr/kpi-web/ (12/17 변경, 예전 https://kpiweb-v3.vercel.app/) — 사내망 주소라 회사 밖에선 안 열림.
- 이름: 사이트 "팀 업무 관리", 설치 앱 아이콘 이름 "업무관리"(시범판도 같은 이름 — 팀장님 요청).
- 용어: 메인 업무 / 서브 업무, 확인 요청, 멈춘 업무(진행 중 + 14일 변경 없음), 평가 등급 탁월+/탁월/우수/미흡/매우미흡(종합 등급 없음, 종합 의견만).
- 날짜는 **한국 시간 기준**(UTC로 자르면 오전 9시 전 입력이 전날이 됨 — 실제 버그였음).

## 6. 업무관리 고유 원칙
- **11/16부터 새 사이트 DB가 원본.** 시트·예전 사이트에 입력해도 새 사이트로 안 넘어옴. 시트 동기화(legacy-sync)는 다시 켜지 않는다(새 사이트 수정을 시트 값으로 되돌렸음).
- 예전 사이트(main 루트)·구글시트는 그대로 유지. **예전 주소 교체(전환)·Pages 소스 Actions 전환은 다시 확인받고** 진행.
- 시트 흔적이 남은 DB(legacy-sync 함수·calendar_events·legacy_id)는 운영 데이터 — 지우지 않는다.
- **사내망은 보기 전용, 양방향 안 함**(11/26 결정). 입력은 외부망에서만.
- 평가: 점수는 팀장이 매기고 시스템은 근거(KPI 연계 업무 1~N번, 일상 업무 N+1~)만 제시. 팀원은 본인 공개 평가만 봄. AI 근거는 팀장 전용.
- KPI 연결은 메인 업무 단위 기본값 + 서브 업무 상속. 빠진 연결은 **제안 후 확인 시에만** 반영.
- 팀원 간 수정 범위는 지금처럼 전체 허용. 대표님께 업무 지시 기능은 보류(넣더라도 팀장 경유/의견만).
- **다시 꺼내지 말 것(팀장님이 정함):** KPI 제출·승인 알림 메일(안 고름), 팀장의 팀원 KPI 수정 시 자동 승인(의도), 삭제된 KPI에 연결된 업무의 연계율(그대로), KPI 투입 지도(안 함), 주간 브리핑 탭(삭제됨).
- 조직별 비밀값(토큰·DB·AI 키)은 코드·git에 넣지 않는다.

## 7. 지금까지 결정된 것
- 2026-10-13 1차 이관: 업무 362·KPI 10·일정 3, verify.sql 칸별 대조 전부 일치. 평가 5단계·KPI 흐름·위쪽 탭·휴대폰 동일 동작 결정.
- 2026-10-13 새 사이트는 `/team-task/v2/` 에 **병행 게시** — 예전 사이트를 살려 둔 채 검증하려고.
- 2026-10-29 회의록 메일(0013) — MDD mail-relay 경유(MS365 앱 정보가 MDD에만 있어서). 받는 사람 = 활동 중 팀원 전원(등록자 제외, 대표님 포함).
- 2026-11-02 조회 권한(0014): 대표님 = viewer, 성과 리포트의 "KPI별 연결 현황"은 숨김.
- 2026-11-16 시트 동기화 끊음(0016) — 팀이 새 사이트에만 입력 중(시트발 업무 10/12 이후 0건)이고 동기화가 새 수정을 되돌려서.
- 2026-11-16 업무 배정 메일(0017): 남이 나를 담당자로 넣거나 바꾸면, 몇 초 사이 여러 건은 한 통, 회의록 할 일과 중복 없음.
- 2026-11-17 알림 3종(0018) 켬: 남이 내 업무 변경(3분 묶음), 평가 공개(등급 미기재), 평일 08:30 마감 요약. 같은 날 게시(main ff93ab0).
- 2026-11-19~20 사내 호스팅: 전산팀이 **DB는 사내 PostgreSQL(B안)** 확정, 사내 사이트 승인, **외부 접속 불가**(VPN은 나중에), 모바일은 "어플리케이션 형태"(방식 미정).
- 2026-11-20 확인 요청·멈춘 업무·잘린 글씨 팝업·사내판 앱 설치 숨김·엑셀 "막힌 점" 빈 칸 제거 구현(미배포). KPI 투입 지도는 안 함.
- 2026-11-20 다른 조직 공유 = **조직마다 사이트·DB 따로**(평가 데이터 분리·우리 팀 데이터 보호), 업데이트는 우리가 일괄.
- 2026-11-26 팀원들이 휴대폰·외부 사용 때문에 외부망 선호 → **외부망 입력 + 사내망 10분 자동 복사(보기 전용)**, 회사 승인(VPN 전까지 임시). 양방향은 충돌·입력 소실·메일 중복 위험으로 안 함.

## 8. 진행 상황과 남은 일 (최신순)
- **2026-12-31 4차 배포 완료 — 경영기획TASK(옛 실장·대표 공유)** (팀장님 "배포해"):
  - 메뉴 이름 **경영기획TASK**(팀장님 지정, 중간에 '경영 데스크' 거쳐 확정) — 탭·제목·업무 창 버튼·메일.
  - 시인성: 맨 위 요약 4칸(진행 중·마감 지남·이번 주 마감·새로 올라온 것, 누르면 걸러 보기) + 카드 오른쪽 큰 마감(D-n·오늘 마감·N일 지남) + 카드에 최근 댓글 한 줄 + 새 글 표시(탭 숫자·NEW·빨간 테두리·새 댓글/새 파일).
  - 메일: 명단 한 분이 올리면 다른 분들께 `[경영기획TASK]` 메일(exec_mails, 3분 묶음, 댓글·파일 내용 미포함, notice_mail_on 따름).
  - **대표님(조회 권한 + 명단)은 이 메뉴만** — 화면은 탭 하나, DB 도 0024 추가 제한 규칙으로 공유된 업무 외 0건(이름·휴일만 보임). 대표님께 회의록·업무 메일 안 보냄. 명단에서 빼면 원래 권한으로 돌아감.
  - 0023(exec_room_notify)·0024(exec_room_viewer_only) 운영 적용: 기존 표 23개 건수·tasks/profiles/groups/명단 지문 전후 동일(업무 479). 실제 계정 권한 확인(트랜잭션 되돌림, 운영에 남은 것 0건).
  - meeting-mail v6 배포(verify_jwt=true 확인) → `[시험 발송] [경영기획TASK]` 1통 팀장님 주소로만 sent. publish-v2(main 8331a0c, 스크립트가 덜 담긴 삭제 파일(' D v2/…')을 v2 밖으로 오판해 멈춰 같은 절차를 수동 마무리 — v2 밖 변경 0건 확인, 판정식 고침) → 실제 번들에 새 문구 확인, 예전 이름 없음.
  - **사내망 사본에서는 대표님이 여전히 전체 조회 가능**(명단 표가 사내에 없음) — 막으려면 별도 작업.
  - 미검증: 실제 상황 메일(실장님이 처음 올릴 때), 실장님 계정 파일 올리기·받기.
  - 남은 일: 팀장님 검토 끝나면 명단에서 팀장님 삭제(아래 SQL) + 팀장님 시험 글 2건(공유 해제됨)·댓글 2·파일 1 정리(승인 후).
- **2026-12-31 배포 완료 — 실장·대표 공유 후속** (팀장님 "배포해"): 메뉴는 모든 분께 표시, 누르면 명단(실장·대표)만 내용 조회 — 나머지는 "조회 권한이 없습니다" 안내. DB 변경 없음. publish-v2(main a39819e) → 실제 번들에 안내 문구 확인, 예전 문구("팀원·팀장 화면에는 보이지 않습니다") 없음. 사내판은 계속 숨김(재배포 불필요).
  - 같은 날 2차 배포(main 7639ded): **업무 수정 창 "삭제" 옆 "실장·대표 공유" 버튼**(쓰기 권한 있는 분만 보임, 누르면 공유 → "✓ 실장·대표 공유됨", 다시 누르면 해제). 실제 번들에 문구 확인. DB 변경 없음.
  - 같은 날 3차 배포(main f9f43e9): 파일 칸 **끌어다 놓기(드래그앤드롭) 첨부**(휴대폰은 "파일 고르기"만, 칸 밖에 놓쳐도 사이트 안 떠남) + 파일별 빨간 **"삭제"** 버튼(올린 분만 — DB 도 올린 분만). 실제 번들·CSS 확인. DB 변경 없음.
  - **팀장님 임시 열람 중**: 검토 기간 동안 운영 `exec_room_members` 에 팀장(김승현)을 `can_write=false`(조회+댓글)로 추가 → 같은 날 운영 시험용으로 `can_write=true`(쓰기 전부)로 올림(12/31, 팀장님 요청). 검토 끝나면 팀장님이 올린 시험 글·파일·댓글도 정리(승인 후). **검토가 끝나면 팀장님 말씀에 따라 이 한 줄을 지운다**: `delete from exec_room_members where profile_id = (select id from profiles where active and title='팀장' and role='lead')`. 팀원은 계속 막힘 확인.
- **2026-12-30 배포 완료 — 실장·대표 공유 메뉴** (팀장님 "모든 데이터를 검토하고 배포해"). 실장님 요청: 대표님과 두 분만 보는 공간. 팀장님도 안 보기로 함("나도 안 볼 거야").
  - 기능: **실장님이 팀 업무 목록에서 골라 공유**(고르기·해제는 실장님만) → 공유한 업무에 **파일 첨부·댓글**. 업무 자체는 원래 자리 그대로(tasks 안 바꿈). 할 일·안건·메모·자료(링크)도 있음.
  - 권한(팀장님 결정): **실장님 = 쓰기 전부 / 대표님 = 조회 + 댓글만**(파일은 받기만). 대표님의 다른 메뉴 조회는 그대로 둠(“신규 메뉴만 조회”를 새 메뉴 안에서 조회만으로 해석 — 다른 메뉴를 숨기라는 뜻이면 따로 확인).
  - 0022(운영 적용 20261230091020 exec_room): 새 표 `exec_room_members`(명단 + `can_write`, 실장 true·대표 false, 화면에서 못 바꿈) · `exec_items`(kind task/todo/memo/link, task_id) · `exec_comments` · `exec_files`, 함수 `is_exec_room()`·`exec_can_write()`·`exec_room_role()`(write/read/null), 비공개 보관함 storage `exec-files`(한 파일 20MB, 무료 요금제 전체 1GB). 직책·권한이 아니라 명단으로 판단. 메일 없음.
  - 적용 전후: 기존 표 19개 건수·tasks/profiles/task_groups 지문 동일(업무 474). 실제 계정으로 권한 확인(트랜잭션 되돌림, 운영에 남은 것 0건): 실장 쓰기·파일 OK, 대표 조회·댓글만, 팀장·팀원 0건·쓰기 막힘.
  - publish-v2(main e991478) → 실제 번들에 메뉴·가져오기·파일 첨부·댓글 문구 확인. 사내 빌드(VITE_DW)에서는 숨김, dw_export·sync.js(`OPS_ONLY`)에서도 제외(명단 표가 profiles 를 가리켜 사내 10분 복사의 truncate 가 막히기 때문). 사내는 재배포 안 함(화면 변화 없음).
  - 예시 화면: `?demo&director`(실장) · `?demo&viewer`(대표). 권한 시험 PGlite 60개(scratchpad, 운영 무관).
  - 미검증: 실장님 계정으로 실제 파일 올리기·받기(storage API 경유) — 처음 쓰실 때 확인. 명단에 사람을 바꾸려면 DB 에서 exec_room_members 직접.
- **2026-12-17 배포 완료** (팀장님 "배포해"): KPI WEB 주소 사내 주소로 변경 + 관리 > 바로가기(팀장이 상단 바로가기 이름·주소 편집). DB 구조 변경 없음.
  - publish-v2(main 7229515) → 실제 사이트 번들에 새 주소·바로가기 문구 확인, 예전 주소 없음.
  - 사내 사본: team-task-dw sync.js 재빌드 → 사내 배포 RUNNING → 사내 번들 확인, health 복사 정상, 저장 403(보기 전용) 유지.
  - 미검증: 팀장님 계정으로 실제 바로가기 저장(운영에서 처음 저장할 때 app_settings 에 quick_links 줄이 생김).
- **2026-12-15 배포 완료** (팀장님 "배포해"): 확인 요청·멈춘 업무·잘린 글씨 팝업·엑셀 '막힌 점' 빈 칸 제거·사내판 앱 설치 숨김.
  - 0019 운영 적용(전후 건수·업무 지문 동일, 업무 459) → meeting-mail v5 재배포(verify_jwt=true 확인) → 시험 발송 2통(업무 배정 시험·완료 보고 시험, 팀장님 주소만) 성공 → publish-v2(main b9266d5), 실제 사이트 번들에 새 문구 확인.
  - 사내 사본: 0021(dw_export 에 task_requests 추가) 운영 적용 + team-task-dw importer TABLES·sync.js(dw_export 제외)·data-digest 수정 → 사내 재배포 RUNNING → 사내 DB 0019 적용, 표 22개 대조 전부 일치, 사내 저장 403(보기 전용) 확인.
  - 미검증: '[확인 요청]' 메일 실제 모양(시험 발송 경로가 없어 실제 요청 때 처음 나감), 팀원 화면에서 [확인]·[완료 보고] 실제 사용.
- **2026-11-26** 사내 자동 복사 운영 시작(0020 `dw_export` 운영 적용, team-task-dw 88c42c1). 표 전체 대조 일치(업무 433), 사내 수정 403 확인. 켜기 전 사내망에서만 입력된 건은 승인받고 외부망에 같은 id로 반영함.
- 2026-12-15 v2 브랜치 GitHub 백업(push) 완료(729fc77까지). v2 push는 사이트 게시와 무관(게시는 main).
- 팀장님 답 대기: 회의록 "할 일·정기 회의" 기능(사용 0건) 뺄지 여부 — 빼지 말고 답 기다림. 자료 관리(OneDrive/SharePoint 연동)는 다음 프로젝트 후보.
- **사내 전환 (VPN 준비 후, 시점 미정):** 사내 DB `sync_key` 행 삭제 → 재시작(입력 가능 모드) → 마지막 복사·대조 → 운영 `drop function public.dw_export(text)` → 대기 메일 skipped 후 사내 `MAIL_ENABLED=true` → AI 키 환경변수. 메일 경로도 바꿔야 함(아래 9절).
- **다른 조직 공유:** 우리 팀 사내 전환 → 1~2주 안정화 → 준비 → 시범 조직 1곳 → 회사 공유 게시판 공개. **준비는 전환 후 시작.** 준비 목록: ① 화면에 박힌 팀 전용 내용(회사·팀 이름: App/Admin/Login)을 관리 화면 설정으로 — 상단 바로가기는 12/17 설정화 완료 ② 새 조직 첫 관리자 등록 ③ 메일을 사내 서버에서 MS365 Graph로 직접 ④ 게시판용 안내서 ⑤ 여러 사이트 일괄 배포 도구(사이트 목록·토큰은 .env에만).
- 휴대폰 앱: 사내 주소가 http라 앱 설치(PWA)는 사내판에서 숨김. 회사 구글 플레이 개발자 계정으로 비공개 안드로이드 앱 배포 가능성(11/23) — 전산팀 방식 결정 대기.

## 9. 다른 시스템과의 관계 · 자세한 기록
- **MDD:** 메일 중계(mail-relay)가 MDD Supabase에 있음 → MDD 설정을 바꾸면 업무관리 메일에도 영향. 사내 전환 때 team-task-dw 의 `RELAY_URL` 을 MDD 사내 mail-relay로(MDD 전환과 맞물림) 또는 사내 서버 직접 발송으로. 상단 바로가기에 MDD 링크.
- **mdd-dw:** team-task-dw 를 넓혀 만든 MDD 사내 서버 — 한쪽에서 고친 공통 문제(예: 복사 시 jsonb 숫자 5.0→5)는 다른 쪽도 확인.
- **엔지니어 업무 현황 (구상, 2026-11-17):** 업무관리의 업그레이드판 — 거래처별 엔지니어 지원 기록 → 비용 대비 기여 가치평가. team-task 코드를 복사한 **별도 저장소·DB**로(운영 업무관리는 안 건드림, 비용은 민감 정보라 권한 분리). 새 대화에서 시작 예정, 미착수.
- **CRM:** 별도 시스템. 11/20 CRM·MDD 기능 검토 후 일부(확인 요청 등)를 업무관리에 도입.
- 자세한 기록: 기억 메모 `C:\Users\user\.claude\projects\C--Users-user-Desktop-projects\memory\` 의 team-task-project.md · team-task-dw-mirror.md · team-task-multi-org.md · company-hosting-dw.md · engineer-support-project.md, 그리고 `git log`(커밋 메시지가 한국어로 상세), `README.md`, `..\team-task-dw\CLAUDE.md`.
