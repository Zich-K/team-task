-- 0023. 실장·대표 공유 — 새 글 표시 + 메일 알림 (2026-12-31 팀장님 요청)
--
-- ① 새 글 표시: 명단마다 '마지막으로 본 때'(seen_at)를 두고, 그 뒤에 다른 분이 올린 글·파일·댓글을 '새 글'로 보여 준다.
--    exec_room_members 에 칸 하나 추가 (기존 값은 그대로). 본 때 기록은 본인 것만 (함수로).
-- ② 메일: 명단의 한 분이 글·업무 공유·파일·댓글을 올리면 명단의 다른 분들에게 메일.
--    - 같은 분이 이어서 올리면 3분 동안 조용해진 뒤 한 통으로 묶는다 (5분 예약 작업이 보냄 → 3~8분 뒤 도착)
--    - 메일에는 종류·제목·파일 이름만 넣고, 댓글 내용·파일 내용은 넣지 않는다 (사이트에서 확인)
--    - 알림 스위치(private_settings.notice_mail_on)가 켜져 있을 때만
--    - 대기열은 따로 둔다(exec_mails) — 사내 사본으로 복사되는 notice_mails 에 제목이 섞이지 않게
-- 사내 사본에는 넣지 않는다 (team-task-dw sync.js OPS_ONLY 'exec_room').
-- 기존 표·값은 바꾸지 않는다 (칸 1개 + 새 표 1개 + 함수·트리거 추가).

alter table public.exec_room_members add column seen_at timestamptz;

-- 본 때를 지금으로 바꾸고, 바꾸기 전 값을 돌려준다 (처음이면 명단에 들어온 때 — 탭 숫자와 같은 기준). 명단 밖이면 null
create or replace function public.exec_mark_seen() returns timestamptz
language plpgsql security definer set search_path = public as $$
declare prev timestamptz;
begin
  select coalesce(m.seen_at, m.added_at) into prev from public.exec_room_members m where m.profile_id = public.current_profile_id();
  update public.exec_room_members set seen_at = now() where profile_id = public.current_profile_id();
  return prev;
end $$;
revoke execute on function public.exec_mark_seen() from public, anon;
grant execute on function public.exec_mark_seen() to authenticated;

-- 마지막으로 본 뒤 다른 분이 올린 것 수 (메뉴 탭 숫자). 명단 밖이면 0
create or replace function public.exec_unread_count() returns int
language sql stable security definer set search_path = public as $$
  with me as (
    select m.profile_id, coalesce(m.seen_at, m.added_at) as since
    from public.exec_room_members m where m.profile_id = public.current_profile_id()
  )
  select coalesce((
    select (select count(*) from public.exec_items i where i.deleted_at is null and i.created_by <> me.profile_id and i.created_at > me.since)
         + (select count(*) from public.exec_comments c join public.exec_items i on i.id = c.item_id
             where i.deleted_at is null and c.author_id <> me.profile_id and c.created_at > me.since)
         + (select count(*) from public.exec_files f join public.exec_items i on i.id = f.item_id
             where i.deleted_at is null and f.uploaded_by <> me.profile_id and f.created_at > me.since)
    from me), 0)::int
$$;
revoke execute on function public.exec_unread_count() from public, anon;
grant execute on function public.exec_unread_count() to authenticated;

-- ── 메일 대기열 ──
create table public.exec_mails (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id),
  actor_id uuid references public.profiles(id),
  -- item: 글·업무 공유 / file: 파일 / comment: 댓글 / test: 시험 발송
  what text not null check (what in ('item', 'file', 'comment', 'test')),
  item_id uuid references public.exec_items(id) on delete cascade,
  label text not null default '',   -- 파일 이름 (글 제목은 보낼 때 다시 읽는다)
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  recipients text[] not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
create index exec_mails_open on public.exec_mails (created_at) where status in ('pending', 'sending');
alter table public.exec_mails enable row level security;
revoke all on public.exec_mails from anon, authenticated;

-- 명단의 다른 분들에게 한 줄씩
create or replace function public.exec_enqueue_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.current_profile_id();
  r jsonb := to_jsonb(new);   -- 세 표의 칸이 달라서 jsonb 로 읽는다
  w text := case tg_table_name when 'exec_items' then 'item' when 'exec_files' then 'file' else 'comment' end;
  item uuid := case tg_table_name when 'exec_items' then (r ->> 'id')::uuid else (r ->> 'item_id')::uuid end;
  lbl text := case tg_table_name when 'exec_files' then r ->> 'name' else '' end;
begin
  if actor is null or not public.notice_mail_on() then return null; end if;
  insert into public.exec_mails (recipient_id, actor_id, what, item_id, label)
  select m.profile_id, actor, w, item, coalesce(lbl, '')
  from public.exec_room_members m join public.profiles p on p.id = m.profile_id
  where m.profile_id <> actor and p.active and p.email is not null;
  return null;
end $$;
revoke execute on function public.exec_enqueue_mail() from public, anon, authenticated;

create trigger exec_items_mail after insert on public.exec_items
  for each row execute function public.exec_enqueue_mail();
create trigger exec_files_mail after insert on public.exec_files
  for each row execute function public.exec_enqueue_mail();
create trigger exec_comments_mail after insert on public.exec_comments
  for each row execute function public.exec_enqueue_mail();

-- 보낼 것을 잡는다: (받는 분, 올린 분) 별로 3분 동안 새로 쌓인 게 없을 때만 (시험 발송은 바로)
create or replace function public.claim_exec_mails() returns setof public.exec_mails
language plpgsql security definer set search_path = public as $$
begin
  update public.exec_mails set status = 'pending', claimed_at = null
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  return query
  update public.exec_mails m set status = 'sending', claimed_at = now()
  where m.id in (
    select p.id from public.exec_mails p
    where p.status = 'pending'
      and (p.what = 'test' or not exists (
        select 1 from public.exec_mails q
        where q.status = 'pending' and q.what <> 'test'
          and q.recipient_id = p.recipient_id and q.actor_id is not distinct from p.actor_id
          and q.created_at > now() - interval '3 minutes'))
    order by p.created_at
    limit 200
    for update skip locked
  )
  returning m.*;
end $$;
revoke execute on function public.claim_exec_mails() from public, anon, authenticated;
grant execute on function public.claim_exec_mails() to service_role;
