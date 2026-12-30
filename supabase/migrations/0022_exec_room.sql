-- 0022. 실장·대표 공유 공간 (2026-12-30 사용자 요청: 실장님이 대표님과 두 분만 공유하는 메뉴)
--
-- ① 팀 업무 공유: 실장님이 팀원들의 업무(tasks) 중 골라 이 공간으로 가져온다 → 두 분만 보는 파일·댓글을 붙인다.
--    고르기·공유 해제는 실장님만(명단의 can_pick). 업무 자체는 원래 자리에 그대로 — tasks 표는 바꾸지 않는다.
-- ② 할 일 · 안건·메모 · 자료(링크)를 올리고 의견(댓글)을 주고받는다 (두 분 모두).
-- ③ 파일 첨부: 비공개 보관함(storage 'exec-files', 한 파일 20MB 까지). 받을 때는 1분짜리 임시 주소.
--
-- 볼 수 있는 사람은 exec_room_members 명단에 있는 분만 — 팀원·팀장(팀장님 본인 결정: "나도 안 볼 거야")도 못 본다.
--   · 직책(title)·권한(role)으로 판단하지 않는다: 관리 화면에서 직책을 바꿔도 이 공간은 열리지 않게.
--   · 명단은 화면에서 바꿀 수 없다 (바꿀 땐 DB 에서 직접).
-- 사내 사본(dw_export)에는 넣지 않는다 — 외부망 사이트에서만 보인다.
-- 기존 표는 바꾸지 않는다 (새 표 4개 + 함수 + 파일 보관함만 추가).

create table public.exec_room_members (
  profile_id uuid primary key references public.profiles(id),
  can_pick boolean not null default false,   -- 팀 업무를 골라 공유·해제할 수 있는 분 (실장님)
  added_at timestamptz not null default now()
);
alter table public.exec_room_members enable row level security;
revoke all on public.exec_room_members from anon, authenticated;

-- 지금의 실장·대표 (활동 중) 두 분
insert into public.exec_room_members (profile_id, can_pick)
select id, title = '실장' from public.profiles where active and title in ('실장', '대표');

create or replace function public.is_exec_room() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.exec_room_members m where m.profile_id = public.current_profile_id())
$$;
create or replace function public.exec_can_pick() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.exec_room_members m where m.profile_id = public.current_profile_id() and m.can_pick)
$$;
-- 화면용: null = 명단에 없음 / 'member' / 'pick'(업무 고르기 가능)
create or replace function public.exec_room_role() returns text
language sql stable security definer set search_path = public as $$
  select case when m.can_pick then 'pick' else 'member' end
  from public.exec_room_members m where m.profile_id = public.current_profile_id()
$$;
revoke execute on function public.is_exec_room() from public, anon;
revoke execute on function public.exec_can_pick() from public, anon;
revoke execute on function public.exec_room_role() from public, anon;
grant execute on function public.is_exec_room() to authenticated;
grant execute on function public.exec_can_pick() to authenticated;
grant execute on function public.exec_room_role() to authenticated;

create table public.exec_items (
  id uuid primary key default gen_random_uuid(),
  -- task 팀 업무(공유한 것) / todo 할 일 / memo 안건·메모 / link 자료
  kind text not null default 'todo' check (kind in ('task', 'todo', 'memo', 'link')),
  task_id uuid references public.tasks(id),
  title text not null check (length(trim(title)) > 0),   -- 팀 업무는 가져올 때의 업무 이름(원래 업무가 지워져도 남게)
  body text not null default '',
  url text not null default '',
  assignee_id uuid references public.profiles(id),
  due_date date,
  done_at timestamptz,
  created_by uuid not null default public.current_profile_id() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((kind = 'task') = (task_id is not null))
);
-- 같은 업무를 두 번 공유하지 않게 (해제한 것은 다시 공유 가능)
create unique index exec_items_task on public.exec_items(task_id) where deleted_at is null;
alter table public.exec_items enable row level security;
revoke all on public.exec_items from anon;
grant select, insert, update on public.exec_items to authenticated;

create policy exec_items_select on public.exec_items for select to authenticated using (public.is_exec_room());
-- 팀 업무 공유는 실장님만, 나머지는 두 분 모두
create policy exec_items_insert on public.exec_items for insert to authenticated
  with check (public.is_exec_room() and created_by = public.current_profile_id() and (kind <> 'task' or public.exec_can_pick()));
-- 고치기·지우기(deleted_at)도 같은 기준. 종류를 '팀 업무'로/에서 바꾸는 것도 실장님만
create policy exec_items_update on public.exec_items for update to authenticated
  using (public.is_exec_room() and (kind <> 'task' or public.exec_can_pick()))
  with check (public.is_exec_room() and (kind <> 'task' or public.exec_can_pick()));

create or replace function public.exec_items_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  return new;
end $$;
revoke execute on function public.exec_items_touch() from public, anon, authenticated;
create trigger exec_items_touch before update on public.exec_items
  for each row execute function public.exec_items_touch();

create table public.exec_comments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.exec_items(id) on delete cascade,
  author_id uuid not null default public.current_profile_id() references public.profiles(id),
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);
create index exec_comments_item on public.exec_comments(item_id);
alter table public.exec_comments enable row level security;
revoke all on public.exec_comments from anon;
grant select, insert, delete on public.exec_comments to authenticated;

create policy exec_comments_select on public.exec_comments for select to authenticated using (public.is_exec_room());
create policy exec_comments_insert on public.exec_comments for insert to authenticated
  with check (public.is_exec_room() and author_id = public.current_profile_id());
-- 내가 쓴 의견만 지운다
create policy exec_comments_delete on public.exec_comments for delete to authenticated
  using (public.is_exec_room() and author_id = public.current_profile_id());

-- ── 첨부 파일 ──
-- 파일 내용은 보관함(storage)에, 이름·크기·올린 사람은 이 표에. 보관함 안 이름은 '<글 id>/<임의 id>.<확장자>' (한글 파일명은 이 표에만)
create table public.exec_files (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.exec_items(id) on delete cascade,
  path text not null unique,
  name text not null check (length(trim(name)) > 0),
  size bigint not null default 0,
  mime text not null default '',
  uploaded_by uuid not null default public.current_profile_id() references public.profiles(id),
  created_at timestamptz not null default now()
);
create index exec_files_item on public.exec_files(item_id);
alter table public.exec_files enable row level security;
revoke all on public.exec_files from anon;
grant select, insert, delete on public.exec_files to authenticated;

create policy exec_files_select on public.exec_files for select to authenticated using (public.is_exec_room());
create policy exec_files_insert on public.exec_files for insert to authenticated
  with check (public.is_exec_room() and uploaded_by = public.current_profile_id()
              and path like item_id::text || '/%');
-- 내가 올린 파일만 지운다
create policy exec_files_delete on public.exec_files for delete to authenticated
  using (public.is_exec_room() and uploaded_by = public.current_profile_id());

-- 비공개 보관함 (공개 주소 없음, 한 파일 20MB)
insert into storage.buckets (id, name, public, file_size_limit)
values ('exec-files', 'exec-files', false, 20971520)
on conflict (id) do nothing;

create policy exec_files_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'exec-files' and public.is_exec_room());
create policy exec_files_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'exec-files' and public.is_exec_room());
create policy exec_files_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'exec-files' and public.is_exec_room()
         and exists (select 1 from public.exec_files f where f.path = objects.name and f.uploaded_by = public.current_profile_id()));
