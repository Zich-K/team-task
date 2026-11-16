-- 0017. 업무 배정 메일 알림 (2026-11-16 사용자 요청)
--
-- 다른 사람이 나를 담당자로 업무를 등록하거나, 담당자를 나로 바꾸면 메일이 간다.
--  - 내가 나에게 넣은 업무는 보내지 않는다.
--  - 사람이 아닌 작업(예전 시트 동기화 등, 로그인한 사람이 없는 변경)은 보내지 않는다.
--  - 몇 초 사이에 같은 사람이 여러 건을 배정하면(엑셀 올리기·회의록 할 일 등) 한 통으로 묶는다.
--  - 회의록 할 일로 생긴 업무는 회의록 메일에 이미 담당·기한이 나가므로 따로 보내지 않는다 (함수에서 판단).
--
-- 메일 발송은 회의록 메일과 같은 길(meeting-mail 함수 → MDD mail-relay → 회사 noreply@)을 쓴다.
-- 저장하는 순간 함수를 바로 부르고, 실패해도 5분마다 도는 예약 작업(meeting-mail-5min)이 이어서 보낸다.

create table public.task_mails (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id),
  actor_id uuid references public.profiles(id),
  -- assigned: 배정 / test: 시험 발송 (제목에 [시험 발송])
  kind text not null default 'assigned' check (kind in ('assigned', 'test')),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  recipients text[] not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
create index task_mails_open on public.task_mails (created_at) where status in ('pending', 'sending');
alter table public.task_mails enable row level security;
revoke all on public.task_mails from anon, authenticated;

create or replace function public.tasks_enqueue_assign_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.current_profile_id();
  others_waiting boolean;
begin
  if actor is null or new.assignee_id is null or new.assignee_id = actor or new.deleted_at is not null then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.assignee_id is not distinct from new.assignee_id then
    return null;
  end if;

  -- 이미 기다리는 배정 메일이 있으면 그 호출이 함께 보낸다 (여러 건을 한 번에 넣을 때 함수를 건마다 부르지 않게)
  select exists (select 1 from public.task_mails where status = 'pending' and created_at > now() - interval '15 seconds')
    into others_waiting;

  insert into public.task_mails (task_id, recipient_id, actor_id) values (new.id, new.assignee_id, actor);

  if not others_waiting then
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
      -- 바로 부르지 못해도 5분 예약 작업이 보낸다. 업무 저장은 그대로 둔다.
      raise warning 'meeting-mail(업무 배정) 호출 실패: %', sqlerrm;
    end;
  end if;
  return null;
end $$;
revoke execute on function public.tasks_enqueue_assign_mail() from public, anon, authenticated;

create trigger tasks_enqueue_assign_mail after insert or update of assignee_id on public.tasks
  for each row execute function public.tasks_enqueue_assign_mail();

-- 보낼 배정 메일을 'sending' 으로 잡는다 (즉시 호출과 예약 작업이 겹쳐도 두 번 보내지 않게, 10분 넘게 멈춘 것은 다시 잡음)
create or replace function public.claim_task_mails() returns setof public.task_mails
language plpgsql security definer set search_path = public as $$
begin
  update public.task_mails set status = 'pending', claimed_at = null
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  return query
  update public.task_mails m set status = 'sending', claimed_at = now()
  where m.id in (
    select p.id from public.task_mails p
    where p.status = 'pending'
    order by p.created_at
    limit 100
    for update skip locked
  )
  returning m.*;
end $$;
revoke execute on function public.claim_task_mails() from public, anon, authenticated;
grant execute on function public.claim_task_mails() to service_role;
