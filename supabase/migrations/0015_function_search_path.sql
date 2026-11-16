-- 0015. 보안 점검 권고 반영 (2026-11-16)
--
-- KPI 승인 확인 함수(kpi_approve_guard)만 search_path 가 고정되어 있지 않았다 (다른 함수는 모두 고정).
-- 동작은 그대로이고, 함수가 참조하는 이름이 다른 스키마의 같은 이름으로 바뀌어 해석될 여지만 없앤다.
alter function public.kpi_approve_guard() set search_path = public;
