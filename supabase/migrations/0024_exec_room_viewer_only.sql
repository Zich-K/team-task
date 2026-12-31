-- 0024. 경영 데스크(옛 '실장·대표 공유')만 보시는 분 — 다른 메뉴 조회 막기 (2026-12-31 팀장님 결정)
-- "대표님은 이 메뉴 외에는 조회가 안되셔야" → 조회 권한(viewer)이면서 경영 데스크 명단에 있는 분(= 대표님)은
--   · 업무: 경영 데스크에 공유된 업무만 (담당자·상태·마감을 보여 드리려고)
--   · 메인 업무: 공유된 업무가 속한 것만 (업무 이름 위에 메인 업무 이름)
--   · 그 밖(변경 기록·확인 요청·KPI·회의록·일정·설정): 0건
--   · 이름 명단(profiles)·휴일은 그대로 (화면에 이름·날짜를 보여야 해서)
-- 방법: 기존 조회 규칙은 그대로 두고, '추가로 통과해야 하는 규칙'(restrictive policy)만 새로 단다.
--   다른 분(팀장·실장·팀원, 명단 밖 조회 권한)에게는 아무 영향 없다. 되돌리기 = 이 규칙들 drop.
-- 사내 사본에는 넣지 않는다 (명단 표가 없음 — team-task-dw sync.js OPS_ONLY 'exec_room').

create or replace function public.is_exec_only() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p join public.exec_room_members m on m.profile_id = p.id
    where p.auth_user_id = auth.uid() and p.active and p.role = 'viewer')
$$;
revoke execute on function public.is_exec_only() from public, anon;
grant execute on function public.is_exec_only() to authenticated;

create policy desk_only_tasks on public.tasks as restrictive for select to authenticated
  using (not public.is_exec_only() or exists (
    select 1 from public.exec_items i where i.task_id = tasks.id and i.deleted_at is null));

create policy desk_only_groups on public.task_groups as restrictive for select to authenticated
  using (not public.is_exec_only() or exists (
    select 1 from public.tasks t join public.exec_items i on i.task_id = t.id
    where t.group_id = task_groups.id and i.deleted_at is null));

create policy desk_only_history on public.task_history as restrictive for select to authenticated using (not public.is_exec_only());
create policy desk_only_requests on public.task_requests as restrictive for select to authenticated using (not public.is_exec_only());
create policy desk_only_kpis on public.kpis as restrictive for select to authenticated using (not public.is_exec_only());
create policy desk_only_kpi_owners on public.kpi_owners as restrictive for select to authenticated using (not public.is_exec_only());
create policy desk_only_meetings on public.meetings as restrictive for select to authenticated using (not public.is_exec_only());
create policy desk_only_meeting_items on public.meeting_items as restrictive for select to authenticated using (not public.is_exec_only());
create policy desk_only_calendar on public.calendar_events as restrictive for select to authenticated using (not public.is_exec_only());
create policy desk_only_settings on public.app_settings as restrictive for select to authenticated using (not public.is_exec_only());
