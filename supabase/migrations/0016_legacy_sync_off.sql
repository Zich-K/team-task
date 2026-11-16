-- 0016. 구글시트 → 새 사이트 동기화 끄기 (2026-11-16, 사용자 결정)
--
-- 30분마다 도는 동기화가 새 사이트에서 고친 내용(주간 리포트 표시 설정, KPI 속성·담당자, 합친 메인 업무,
-- 시트 줄이 바뀐 업무의 수정·KPI 연결)을 시트 값으로 되돌리고 있었다.
-- 끄기 직전 확인: 시트에서 넘어온 업무는 10/13 이관 때의 362건 그대로이고(10/12 이후 새로 생긴 것 없음),
-- 최근 14일 동안 동기화가 바꾼 업무는 0건, 같은 기간 새 사이트에서 등록된 업무는 26건 — 팀은 새 사이트에만 입력하고 있다.
--
-- 구글시트와 예전 사이트는 그대로 둔다 (지우지 않는다). 동기화 함수(legacy-sync)도 남겨 두되 설정이 꺼져 있으면 동작하지 않는다.
-- 다시 켜려면: 아래 설정을 true 로 바꾸고 0007_legacy_sync_cron.sql 의 cron.schedule 을 다시 실행한다.
update public.app_settings set value = 'false'::jsonb, updated_at = now() where key = 'legacy_sync_enabled';

select cron.unschedule('legacy-sync-30min') where exists (select 1 from cron.job where jobname = 'legacy-sync-30min');
