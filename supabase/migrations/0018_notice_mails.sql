-- 0018. 알림 메일 3종 (2026-11-17 사용자 요청)
--  1) 마감 지남·오늘 마감·곧 마감 업무를 평일 아침 8시 30분에 본인에게 요약 (공휴일·주말 제외)
--  2) 팀장이 평가를 본인에게 공개하면 본인에게 (점수·의견은 메일에 넣지 않고 사이트에서 보게 함)
--  3) 다른 사람이 내 업무를 바꾸거나 삭제하거나 담당에서 빼면 나에게
--     - 내가 내 업무를 바꾼 것은 보내지 않는다
--     - 같은 사람이 이어서 고치면(칸마다 저장 등) 3분 동안 조용해진 뒤 한 통으로 묶는다
--     - 고쳤다가 원래대로 되돌린 칸은 빼고, 전부 되돌렸으면 보내지 않는다
--     - KPI 연결만 바뀐 것, 메인 업무 합치기(팀장 정리 작업)는 보내지 않는다
--     - 새 담당자에게는 기존 '업무 배정' 메일(0017)이 가므로 이 메일은 이전 담당자에게만 간다
--
-- 스위치: private_settings.notice_mail_on = 'true' 일 때만 쌓는다 (처음엔 꺼 둠 — 시험 메일 확인 뒤 켬).
-- 메일은 meeting-mail 함수가 회의록·배정 메일과 같은 길(MDD mail-relay → 회사 noreply@)로 보낸다.

insert into public.private_settings (key, value) values ('notice_mail_on', 'false')
on conflict (key) do nothing;

create or replace function public.notice_mail_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true' from public.private_settings where key = 'notice_mail_on'), false)
$$;
revoke execute on function public.notice_mail_on() from public, anon, authenticated;

create table public.notice_mails (
  id uuid primary key default gen_random_uuid(),
  -- task_changed: 남이 내 업무를 바꿈 / eval_released: 평가 공개 / due_digest: 아침 마감 요약
  kind text not null check (kind in ('task_changed', 'eval_released', 'due_digest')),
  recipient_id uuid not null references public.profiles(id),
  actor_id uuid references public.profiles(id),
  task_id uuid references public.tasks(id) on delete cascade,
  evaluation_id uuid references public.evaluations(id) on delete cascade,
  digest_day date,
  before jsonb,
  after jsonb,
  -- 시험 발송 (제목에 [시험 발송], 조건 확인 없이 보냄)
  test boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  recipients text[] not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  -- 아침 요약은 하루 한 통 (예약 작업이 두 번 돌아도)
  unique (kind, recipient_id, digest_day)
);
create index notice_mails_open on public.notice_mails (created_at) where status in ('pending', 'sending');
alter table public.notice_mails enable row level security;
revoke all on public.notice_mails from anon, authenticated;

-- ── 3) 남이 내 업무를 바꿈 ──
-- 업무명은 서브 업무명(없으면 업무명) 하나로 본다
create or replace function public.task_notice_fields(t public.tasks) returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'name', coalesce(nullif(t.sub_title, ''), t.title),
    'group_id', t.group_id,
    'status', t.status,
    'start_date', t.start_date,
    'end_date', t.end_date,
    'note', t.note,
    'block_note', t.block_note,
    'priority', t.priority,
    'assignee_id', t.assignee_id,
    'deleted', t.deleted_at is not null)
$$;

create or replace function public.tasks_enqueue_change_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.current_profile_id();
  o jsonb;
  n jsonb;
  changed text[];
begin
  if actor is null or old.assignee_id is null or old.assignee_id = actor or old.deleted_at is not null
     or coalesce(current_setting('app.quiet_task_mail', true), '') = 'on'
     or not public.notice_mail_on() then
    return null;
  end if;
  o := public.task_notice_fields(old);
  n := public.task_notice_fields(new);
  select array_agg(key) into changed from jsonb_each(o) where n -> key is distinct from value;
  if changed is null then return null; end if;

  insert into public.notice_mails (kind, recipient_id, actor_id, task_id, before, after)
  values ('task_changed', old.assignee_id, actor, new.id,
          (select jsonb_object_agg(k, o -> k) from unnest(changed) k),
          (select jsonb_object_agg(k, n -> k) from unnest(changed) k));
  return null;
end $$;
revoke execute on function public.tasks_enqueue_change_mail() from public, anon, authenticated;

create trigger tasks_enqueue_change_mail after update on public.tasks
  for each row execute function public.tasks_enqueue_change_mail();

-- 메인 업무 합치기는 정리 작업이라 업무 변경 메일을 보내지 않는다 (나머지는 0001 과 같음)
create or replace function public.merge_task_groups(source uuid, target uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_lead() then raise exception '팀장만 합칠 수 있습니다'; end if;
  if source = target then return; end if;
  perform set_config('app.quiet_task_mail', 'on', true);
  update public.tasks set group_id = target where group_id = source;
  update public.task_groups set merged_into = target where id = source;
  perform set_config('app.quiet_task_mail', '', true);
end $$;

-- ── 2) 평가 공개 ──
create or replace function public.evaluations_enqueue_release_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.current_profile_id();
begin
  if new.status <> 'released' or (tg_op = 'UPDATE' and old.status = 'released')
     or new.profile_id = actor or not public.notice_mail_on() then
    return null;
  end if;
  insert into public.notice_mails (kind, recipient_id, actor_id, evaluation_id)
  values ('eval_released', new.profile_id, actor, new.id);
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
    raise warning 'meeting-mail(평가 공개) 호출 실패: %', sqlerrm;
  end;
  return null;
end $$;
revoke execute on function public.evaluations_enqueue_release_mail() from public, anon, authenticated;

create trigger evaluations_enqueue_release_mail after insert or update of status on public.evaluations
  for each row execute function public.evaluations_enqueue_release_mail();

-- ── 1) 아침 마감 요약 ──
-- 오늘(한국 시간)이 평일이고 공휴일이 아니면, 10일 안에 마감이거나 마감이 지난 미완료 업무가 있는 사람마다 한 줄
-- (명절 연휴가 끼어도 3영업일을 넉넉히 덮도록).
-- 정확한 목록(마감 지남 / 오늘 / 3영업일 안)은 보낼 때 함수가 다시 계산한다.
create or replace function public.enqueue_due_digest() returns int
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  added int;
begin
  if not public.notice_mail_on() or extract(isodow from today) > 5
     or exists (select 1 from public.holidays where day = today) then
    return 0;
  end if;
  insert into public.notice_mails (kind, recipient_id, digest_day)
  select 'due_digest', p.id, today
  from public.profiles p
  where p.active and p.email is not null and p.role <> 'viewer'
    and exists (select 1 from public.tasks t
                where t.assignee_id = p.id and t.deleted_at is null and t.status <> '완료'
                  and t.end_date <= today + 10)
  on conflict (kind, recipient_id, digest_day) do nothing;
  get diagnostics added = row_count;
  return added;
end $$;
revoke execute on function public.enqueue_due_digest() from public, anon, authenticated;

-- 보낼 알림을 'sending' 으로 잡는다. 업무 변경은 (받는 사람, 고친 사람) 별로 3분 동안 새 변경이 없을 때만.
create or replace function public.claim_notice_mails() returns setof public.notice_mails
language plpgsql security definer set search_path = public as $$
begin
  update public.notice_mails set status = 'pending', claimed_at = null
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  return query
  update public.notice_mails m set status = 'sending', claimed_at = now()
  where m.id in (
    select p.id from public.notice_mails p
    where p.status = 'pending'
      and (p.kind <> 'task_changed' or p.test or not exists (
        select 1 from public.notice_mails q
        where q.kind = 'task_changed' and q.status = 'pending'
          and q.recipient_id = p.recipient_id and q.actor_id is not distinct from p.actor_id
          and q.created_at > now() - interval '3 minutes'))
    order by p.created_at
    limit 200
    for update skip locked
  )
  returning m.*;
end $$;
revoke execute on function public.claim_notice_mails() from public, anon, authenticated;
grant execute on function public.claim_notice_mails() to service_role;

-- 평일 아침 8:30 (한국 시간) = 전날 23:30 UTC, 일~목
select cron.schedule(
  'due-digest-weekday',
  '30 23 * * 0-4',
  $$ select public.enqueue_due_digest();
     select net.http_post(
       url := 'https://dmoeobuhhtvwggwqjmqo.supabase.co/functions/v1/meeting-mail',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRtb2VvYnVoaHR2d2dnd3FqbXFvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4NTYzOTAsImV4cCI6MjEwNzQzMjM5MH0.QqTqaajqpPsrY9Uey8Y-QugJd4cIpytPePxpLuJpk9E'),
       body := '{}'::jsonb,
       timeout_milliseconds := 60000) $$
);
