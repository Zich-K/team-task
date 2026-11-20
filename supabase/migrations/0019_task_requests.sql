-- 0019. 확인 요청 (2026-11-20 사용자 요청 — MDD 의 '확인 요청'을 업무관리에 맞게)
--
-- 팀장이 팀원 업무에 '확인 요청'을 걸면:
--   팀원  : [확인] → (일을 마치면) [완료 보고] (한 줄 메모, 업무는 '완료'가 됨)
--   팀장  : 확인 안 한 요청 / 진행 중 / 완료 보고를 대시보드에서 모아 본다
--   메일  : 요청할 때 담당자에게 '[확인 요청]' (새로 배정하는 업무면 배정 메일이 확인 요청 메일로 바뀌어 한 통만),
--           완료 보고하면 요청한 팀장에게 '[완료 보고]'
--
-- 업무 표(tasks)는 바꾸지 않고 따로 표를 둔다 — 기존 변경 이력·변경 알림·배정 메일 규칙에 영향이 없게.
-- 조회 권한(대표님)은 요청을 보낼 수 없다 (2026-11 결정: 업무 지시 기능은 팀장 ↔ 팀원 사이만).

create table public.task_requests (
  task_id uuid primary key references public.tasks(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  requested_at timestamptz not null default now(),
  acked_at timestamptz,          -- 팀원이 [확인]
  done_at timestamptz,           -- 완료 보고(또는 업무를 '완료'로 바꿈)
  done_note text not null default ''
);
alter table public.task_requests enable row level security;
revoke all on public.task_requests from anon;
grant select, insert, delete on public.task_requests to authenticated;

create policy task_requests_select on public.task_requests for select to authenticated using (public.is_member());
-- 팀장만, 본인 이름으로, 다른 사람이 담당인 업무에
create policy task_requests_insert on public.task_requests for insert to authenticated with check (
  public.is_lead() and requested_by = public.current_profile_id()
  and exists (select 1 from public.tasks t where t.id = task_id and t.deleted_at is null
              and t.assignee_id is not null and t.assignee_id <> requested_by));
-- 요청 취소는 팀장
create policy task_requests_delete on public.task_requests for delete to authenticated using (public.is_lead());

-- [확인]: 그 업무의 담당자만
create or replace function public.task_request_ack(p_task uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.task_requests r set acked_at = coalesce(r.acked_at, now())
  where r.task_id = p_task
    and exists (select 1 from public.tasks t where t.id = p_task and t.assignee_id = public.current_profile_id());
  if not found then raise exception '내가 받은 확인 요청이 아닙니다'; end if;
end $$;
revoke execute on function public.task_request_ack(uuid) from public, anon;
grant execute on function public.task_request_ack(uuid) to authenticated;

-- [완료 보고]: 메모를 남기고 업무를 '완료'로 (이미 완료면 상태는 그대로)
create or replace function public.task_request_done(p_task uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.task_requests r
     set acked_at = coalesce(r.acked_at, now()), done_note = left(coalesce(trim(p_note), ''), 500)
   where r.task_id = p_task
     and exists (select 1 from public.tasks t where t.id = p_task and t.assignee_id = public.current_profile_id());
  if not found then raise exception '내가 받은 확인 요청이 아닙니다'; end if;
  update public.tasks set status = '완료' where id = p_task and status <> '완료';
  update public.task_requests set done_at = coalesce(done_at, now()) where task_id = p_task;
end $$;
revoke execute on function public.task_request_done(uuid, text) from public, anon;
grant execute on function public.task_request_done(uuid, text) to authenticated;

-- 업무를 평소처럼 '완료'로 바꿔도 완료 보고로 본다
create or replace function public.tasks_request_done() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = '완료' and old.status is distinct from '완료' then
    update public.task_requests set done_at = now(), acked_at = coalesce(acked_at, now())
    where task_id = new.id and done_at is null;
  end if;
  return null;
end $$;
revoke execute on function public.tasks_request_done() from public, anon, authenticated;
create trigger tasks_request_done after update of status on public.tasks
  for each row execute function public.tasks_request_done();

-- ── 메일 ──
alter table public.task_mails drop constraint task_mails_kind_check;
alter table public.task_mails add constraint task_mails_kind_check check (kind in ('assigned', 'test', 'requested'));
alter table public.notice_mails drop constraint notice_mails_kind_check;
alter table public.notice_mails add constraint notice_mails_kind_check
  check (kind in ('task_changed', 'eval_released', 'due_digest', 'request_done'));

create or replace function public.task_requests_enqueue_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.current_profile_id();
  assignee uuid;
  queued boolean := false;
begin
  if tg_op = 'INSERT' then
    select t.assignee_id into assignee from public.tasks t where t.id = new.task_id;
    -- 방금 배정 메일이 쌓였으면 그 메일이 '확인 요청'으로 나간다 (한 통만)
    if assignee is not null and not exists (
         select 1 from public.task_mails m where m.task_id = new.task_id and m.recipient_id = assignee
           and m.created_at > now() - interval '2 minutes' and m.status in ('pending', 'sending')) then
      insert into public.task_mails (task_id, recipient_id, actor_id, kind) values (new.task_id, assignee, new.requested_by, 'requested');
      queued := true;
    end if;
  elsif new.done_at is not null and old.done_at is null and actor is distinct from new.requested_by and public.notice_mail_on() then
    insert into public.notice_mails (kind, recipient_id, actor_id, task_id) values ('request_done', new.requested_by, actor, new.task_id);
    queued := true;
  end if;

  if queued then
    begin
      perform net.http_post(
        url := 'https://dmoeobuhhtvwggwqjmqo.supabase.co/functions/v1/meeting-mail?kick=1',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          -- 공개(anon) 키
          'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRtb2VvYnVoaHR2d2dnd3FqbXFvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4NTYzOTAsImV4cCI6MjEwNzQzMjM5MH0.QqTqaajqpPsrY9Uey8Y-QugJd4cIpytPePxpLuJpk9E'),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000);
    exception when others then
      -- 바로 부르지 못해도 5분 예약 작업이 보낸다
      raise warning 'meeting-mail(확인 요청) 호출 실패: %', sqlerrm;
    end;
  end if;
  return null;
end $$;
revoke execute on function public.task_requests_enqueue_mail() from public, anon, authenticated;
create trigger task_requests_enqueue_mail after insert or update of done_at on public.task_requests
  for each row execute function public.task_requests_enqueue_mail();
