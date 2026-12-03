-- =========================================================
--  NO HAY PROBLEMA · base de datos (Supabase)
--  Pegá TODO esto en Supabase → SQL Editor → New query → Run
-- =========================================================

-- ---------- tablas ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users on delete cascade
);

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null check (char_length(name) between 3 and 60),
  bio text not null default '' check (char_length(bio) <= 300),
  avatar_url text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('image','video')),
  path text not null,
  caption text not null default '' check (char_length(caption) <= 500),
  created_at timestamptz not null default now()
);

create table if not exists public.likes (
  post_id uuid not null references public.posts on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  primary key (post_id, user_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  target text not null check (char_length(target) <= 120),
  body text not null check (char_length(body) between 1 and 400),
  created_at timestamptz not null default now()
);

create table if not exists public.preds (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  picks jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------- funciones de permisos ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or exists (select 1 from public.profiles where id = auth.uid() and status = 'approved')
$$;

-- Solo el admin puede aprobar / rechazar. Nadie se auto-aprueba.
create or replace function public.guard_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    if tg_op = 'INSERT' then new.status := 'pending';
    else new.status := old.status; end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_status on public.profiles;
create trigger guard_status before insert or update on public.profiles
for each row execute function public.guard_status();

-- El admin ve el mail de cada cuenta en su panel (nadie más).
create or replace function public.admin_emails() returns table (id uuid, email text)
language sql stable security definer set search_path = public, auth as $$
  select u.id, u.email::text from auth.users u where public.is_admin()
$$;

-- ---------- seguridad por fila ----------
alter table public.admins   enable row level security;
alter table public.profiles enable row level security;
alter table public.posts    enable row level security;
alter table public.likes    enable row level security;
alter table public.comments enable row level security;
alter table public.preds    enable row level security;

drop policy if exists "admins read" on public.admins;
-- cada uno solo puede ver si ÉL es admin: nadie más sabe quién es el admin
create policy "admins read" on public.admins for select to authenticated using (user_id = auth.uid());

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_member());
drop policy if exists "profiles insert" on public.profiles;
create policy "profiles insert" on public.profiles for insert to authenticated
  with check (id = auth.uid());
drop policy if exists "profiles update" on public.profiles;
create policy "profiles update" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());
drop policy if exists "profiles delete" on public.profiles;
create policy "profiles delete" on public.profiles for delete to authenticated using (public.is_admin());

drop policy if exists "posts read" on public.posts;
create policy "posts read" on public.posts for select to authenticated using (public.is_member());
drop policy if exists "posts insert" on public.posts;
create policy "posts insert" on public.posts for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());
drop policy if exists "posts delete" on public.posts;
create policy "posts delete" on public.posts for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "likes read" on public.likes;
create policy "likes read" on public.likes for select to authenticated using (public.is_member());
drop policy if exists "likes insert" on public.likes;
create policy "likes insert" on public.likes for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());
drop policy if exists "likes delete" on public.likes;
create policy "likes delete" on public.likes for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "comments read" on public.comments;
create policy "comments read" on public.comments for select to authenticated using (public.is_member());
drop policy if exists "comments insert" on public.comments;
create policy "comments insert" on public.comments for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());
drop policy if exists "comments delete" on public.comments;
create policy "comments delete" on public.comments for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "preds read" on public.preds;
create policy "preds read" on public.preds for select to authenticated using (public.is_member());
drop policy if exists "preds insert" on public.preds;
create policy "preds insert" on public.preds for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());
drop policy if exists "preds update" on public.preds;
create policy "preds update" on public.preds for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_member());

-- ---------- fotos y videos (Storage) ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = 52428800;

drop policy if exists "media upload own folder" on storage.objects;
create policy "media upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "media delete own or admin" on storage.objects;
create policy "media delete own or admin" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ---------- tiempo real ----------
do $$
declare t text;
begin
  foreach t in array array['profiles','posts','likes','comments','preds'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
