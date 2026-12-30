-- 0022. 실장·대표 공유 공간 (2026-12-30 사용자 요청: 실장님이 대표님과 두 분만 공유하는 메뉴)
--
-- 할 일 · 안건·메모 · 자료(링크) 를 올리고 의견(댓글)을 주고받는다.
-- 볼 수 있는 사람은 exec_room_members 명단에 있는 분만 — 팀원·팀장(팀장님 본인 결정: "나도 안 볼 거야")도 못 본다.
--   · 직책(title)·권한(role)으로 판단하지 않는다: 관리 화면에서 직책을 바꿔도 이 공간은 열리지 않게.
--   · 명단은 화면에서 바꿀 수 없다 (바꿀 땐 DB 에서 직접).
-- 사내 사본(dw_export)에는 넣지 않는다 — 외부망 사이트에서만 보인다.
-- 기존 표는 바꾸지 않는다 (새 표 3개 + 함수만 추가).

create table public.exec_room_members (
  profile_id uuid primary key references public.profiles(id),
  added_at timestamptz not null default now()
);
alter table public.exec_room_members enable row level security;
revoke all on public.exec_room_members from anon, authenticated;

-- 지금의 실장·대표 (활동 중) 두 분
insert into public.exec_room_members (profile_id)
select id from public.profiles where active and title in ('실장', '대표');

create or replace function public.is_exec_room() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.exec_room_members m where m.profile_id = public.current_profile_id())
$$;
revoke execute on function public.is_exec_room() from public, anon;
grant execute on function public.is_exec_room() to authenticated;

create table public.exec_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'todo' check (kind in ('todo', 'memo', 'link')),  -- 할 일 / 안건·메모 / 자료
  title text not null check (length(trim(title)) > 0),
  body text not null default '',
  url text not null default '',
  assignee_id uuid references public.profiles(id),
  due_date date,
  done_at timestamptz,
  created_by uuid not null default public.current_profile_id() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.exec_items enable row level security;
revoke all on public.exec_items from anon;
grant select, insert, update on public.exec_items to authenticated;

create policy exec_items_select on public.exec_items for select to authenticated using (public.is_exec_room());
create policy exec_items_insert on public.exec_items for insert to authenticated
  with check (public.is_exec_room() and created_by = public.current_profile_id());
-- 두 분 모두 고칠 수 있다 (삭제는 deleted_at 을 채우는 방식)
create policy exec_items_update on public.exec_items for update to authenticated
  using (public.is_exec_room()) with check (public.is_exec_room());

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
