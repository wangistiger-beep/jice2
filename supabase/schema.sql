-- Supabase schema for jice project (cases + interactions + moderation)

-- Extensions
create extension if not exists pgcrypto;

-- =========================
-- profiles (user/admin + approval)
-- =========================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text,
  role text not null default 'user' check (role in ('user', 'admin')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, role, status)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'username', new.email),
    'user',
    'pending'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.tg_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_set_updated_at on public.profiles;
create trigger trg_profiles_set_updated_at
before update on public.profiles
for each row execute function public.tg_set_updated_at();

alter table public.profiles enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin' and p.status = 'approved'
  );
$$;

create or replace function public.is_approved_user()
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.status = 'approved'
  );
$$;

-- profiles policies
-- Allow anyone to read approved usernames (for displaying author/comment usernames).
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_public_approved_or_owner_or_admin"
on public.profiles for select
using (status = 'approved' or auth.uid() = id or public.is_admin());

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
on public.profiles for insert
with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
on public.profiles for update
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "profiles_admin_update_any" on public.profiles;
create policy "profiles_admin_update_any"
on public.profiles for update
using (public.is_admin())
with check (public.is_admin());

-- =========================
-- cases
-- =========================
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text,
  product_type text,
  logo text,
  tags text[] not null default '{}',
  case_type text not null default 'failure' check (case_type in ('failure', 'success')),

  custom_industry text,

  profit_amount text,
  loss_amount text,

  -- nested sections from current frontend model
  profile jsonb not null default '{}'::jsonb,
  success jsonb not null default '{}'::jsonb,
  failure jsonb not null default '{}'::jsonb,
  assessment jsonb not null default '{}'::jsonb,
  rebuild jsonb not null default '{}'::jsonb,
  execution jsonb not null default '{}'::jsonb,
  monetization jsonb not null default '{}'::jsonb,

  market_potential_score int,
  potential_scale int,
  rebuild_potential int,

  disclaimer text,

  status text not null default 'pending' check (status in ('draft', 'pending', 'published', 'rejected')),

  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  reviewer_id uuid references auth.users(id),
  review_notes text,
  reviewed_at timestamptz,

  is_recommended boolean not null default false,
  recommended_at timestamptz,
  recommended_by uuid references auth.users(id)
);

drop trigger if exists trg_cases_set_updated_at on public.cases;
create trigger trg_cases_set_updated_at
before update on public.cases
for each row execute function public.tg_set_updated_at();

create index if not exists idx_cases_status on public.cases(status);
create index if not exists idx_cases_created_at on public.cases(created_at desc);
create index if not exists idx_cases_created_by on public.cases(created_by);
create index if not exists idx_cases_is_recommended on public.cases(is_recommended);

alter table public.cases enable row level security;

-- Select: public can see published; author can see own; admin can see all
drop policy if exists "cases_select_published_or_owner_or_admin" on public.cases;
create policy "cases_select_published_or_owner_or_admin"
on public.cases for select
using (
  status = 'published'
  or created_by = auth.uid()
  or public.is_admin()
);

-- Insert: only approved users can create, must be own
drop policy if exists "cases_insert_own" on public.cases;
create policy "cases_insert_own"
on public.cases for insert
with check (
  auth.uid() is not null
  and public.is_approved_user()
  and created_by = auth.uid()
);

-- Update: owner can edit when not published (draft/pending/rejected)
drop policy if exists "cases_update_owner_non_published" on public.cases;
create policy "cases_update_owner_non_published"
on public.cases for update
using (
  created_by = auth.uid()
  and status <> 'published'
  and not public.is_admin()
)
with check (
  created_by = auth.uid()
  and status <> 'published'
);

-- Update: admin can update any
drop policy if exists "cases_update_admin" on public.cases;
create policy "cases_update_admin"
on public.cases for update
using (public.is_admin())
with check (public.is_admin());

-- Delete: admin any; owner if not published
drop policy if exists "cases_delete_admin" on public.cases;
create policy "cases_delete_admin"
on public.cases for delete
using (public.is_admin());

drop policy if exists "cases_delete_owner_non_published" on public.cases;
create policy "cases_delete_owner_non_published"
on public.cases for delete
using (created_by = auth.uid() and status <> 'published');

-- =========================
-- tags (official tag library)
-- =========================
create table if not exists public.tags (
  id bigserial primary key,
  name text not null unique,
  slug text not null unique,
  is_official boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_tags_is_official on public.tags(is_official);

alter table public.tags enable row level security;

drop policy if exists "tags_select_any" on public.tags;
create policy "tags_select_any"
on public.tags for select
using (true);

drop policy if exists "tags_admin_write" on public.tags;
create policy "tags_admin_write"
on public.tags for all
using (public.is_admin())
with check (public.is_admin());

-- Seed initial official tags (safe to re-run)
insert into public.tags (name, slug, is_official)
values
  ('市场需求不足', 'no-market-need', true),
  ('商业模式失败', 'business-model-fail', true),
  ('单位经济模型失败', 'unit-economics-fail', true),
  ('烧钱过快', 'burn-too-fast', true),
  ('增长停滞', 'growth-stall', true),
  ('获客成本过高', 'cac-too-high', true),
  ('留存问题', 'retention-issue', true),
  ('产品体验差', 'bad-ux', true),
  ('技术瓶颈', 'tech-bottleneck', true),
  ('团队/管理问题', 'team-management', true),
  ('竞争激烈', 'high-competition', true),
  ('定价策略错误', 'pricing-mistake', true),
  ('融资失败', 'funding-fail', true),
  ('现金流断裂', 'cashflow-break', true),
  ('合规/监管风险', 'regulatory-risk', true),
  ('战略失误', 'strategy-mistake', true)
on conflict (slug) do nothing;

-- =========================
-- industries (extensible taxonomy)
-- =========================
create table if not exists public.industries (
  id bigserial primary key,
  name text not null,
  slug text not null unique,
  parent_id bigint references public.industries(id) on delete set null,
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_industries_parent_id on public.industries(parent_id);
create index if not exists idx_industries_is_active on public.industries(is_active);

alter table public.industries enable row level security;

drop policy if exists "industries_select_any" on public.industries;
create policy "industries_select_any"
on public.industries for select
using (true);

drop policy if exists "industries_admin_write" on public.industries;
create policy "industries_admin_write"
on public.industries for all
using (public.is_admin())
with check (public.is_admin());

-- Seed initial industries (safe to re-run)
insert into public.industries (name, slug, parent_id, aliases, is_active)
values
  ('软件与SaaS', 'software-saas', null, array['SaaS','软件','企业软件'], true),
  ('人工智能', 'ai', null, array['AI','机器学习','大模型'], true),
  ('电商', 'ecommerce', null, array['电子商务','零售电商'], true),
  ('金融科技', 'fintech', null, array['FinTech','支付','借贷'], true),
  ('医疗健康', 'healthcare', null, array['医疗','健康','医药'], true),
  ('教育', 'edtech', null, array['教育科技','在线教育'], true),
  ('消费品牌', 'consumer', null, array['消费','品牌','DTC'], true),
  ('社交与内容', 'social-content', null, array['社交','内容','媒体'], true),
  ('硬件与IoT', 'hardware-iot', null, array['硬件','IoT','智能硬件'], true),
  ('出行与汽车', 'mobility-auto', null, array['出行','汽车','交通'], true),
  ('物流与供应链', 'logistics-supplychain', null, array['物流','供应链'], true),
  ('能源与环保', 'energy-climate', null, array['清洁能源','环保','气候科技'], true),
  ('游戏与娱乐', 'gaming-entertainment', null, array['游戏','娱乐'], true),
  ('其他', 'other', null, array['其它','Other'], true)
on conflict (slug) do nothing;

-- =========================
-- case_industries (many-to-many)
-- =========================
create table if not exists public.case_industries (
  case_id uuid not null references public.cases(id) on delete cascade,
  industry_id bigint not null references public.industries(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (case_id, industry_id)
);

create index if not exists idx_case_industries_case_id on public.case_industries(case_id);
create index if not exists idx_case_industries_industry_id on public.case_industries(industry_id);

alter table public.case_industries enable row level security;

-- Read: allowed if the linked case is visible to current user (published/owner/admin)
drop policy if exists "case_industries_select_visible_case" on public.case_industries;
create policy "case_industries_select_visible_case"
on public.case_industries for select
using (
  exists (
    select 1 from public.cases c
    where c.id = case_id
      and (
        c.status = 'published'
        or c.created_by = auth.uid()
        or public.is_admin()
      )
  )
);

-- Write: owner can edit when case is not published; admin can edit any
drop policy if exists "case_industries_write_owner_non_published_or_admin" on public.case_industries;
create policy "case_industries_write_owner_non_published_or_admin"
on public.case_industries for insert
with check (
  exists (
    select 1 from public.cases c
    where c.id = case_id
      and (
        public.is_admin()
        or (c.created_by = auth.uid() and c.status <> 'published' and public.is_approved_user())
      )
  )
);

drop policy if exists "case_industries_delete_owner_non_published_or_admin" on public.case_industries;
create policy "case_industries_delete_owner_non_published_or_admin"
on public.case_industries for delete
using (
  exists (
    select 1 from public.cases c
    where c.id = case_id
      and (
        public.is_admin()
        or (c.created_by = auth.uid() and c.status <> 'published')
      )
  )
);

-- =========================
-- case_views (for view counters)
-- =========================
create table if not exists public.case_views (
  id bigserial primary key,
  case_id uuid not null references public.cases(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  viewer_id uuid references auth.users(id)
);

create index if not exists idx_case_views_case_id on public.case_views(case_id);
create index if not exists idx_case_views_viewed_at on public.case_views(viewed_at desc);

alter table public.case_views enable row level security;

-- Anyone can insert view event
drop policy if exists "case_views_insert_any" on public.case_views;
create policy "case_views_insert_any"
on public.case_views for insert
with check (true);

-- Only admin can read raw view events
drop policy if exists "case_views_select_admin" on public.case_views;
create policy "case_views_select_admin"
on public.case_views for select
using (public.is_admin());

create or replace function public.log_case_view(p_case_id uuid, p_viewer_id uuid default null)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  insert into public.case_views (case_id, viewer_id)
  values (p_case_id, p_viewer_id);
end;
$$;

-- =========================
-- case_likes
-- =========================
create table if not exists public.case_likes (
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

create index if not exists idx_case_likes_case_id on public.case_likes(case_id);

alter table public.case_likes enable row level security;

drop policy if exists "case_likes_select_any" on public.case_likes;
create policy "case_likes_select_any"
on public.case_likes for select
using (true);

drop policy if exists "case_likes_insert_approved_user" on public.case_likes;
create policy "case_likes_insert_approved_user"
on public.case_likes for insert
with check (
  auth.uid() = user_id
  and public.is_approved_user()
);

drop policy if exists "case_likes_delete_own" on public.case_likes;
create policy "case_likes_delete_own"
on public.case_likes for delete
using (auth.uid() = user_id);

-- =========================
-- case_comments
-- =========================
create table if not exists public.case_comments (
  id bigserial primary key,
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null,
  status text not null default 'approved' check (status in ('approved', 'hidden')),
  created_at timestamptz not null default now()
);

create index if not exists idx_case_comments_case_id on public.case_comments(case_id);
create index if not exists idx_case_comments_created_at on public.case_comments(created_at desc);

alter table public.case_comments enable row level security;

-- Read: only for published case OR admin OR comment owner; and only approved comments unless admin/owner
drop policy if exists "case_comments_select" on public.case_comments;
create policy "case_comments_select"
on public.case_comments for select
using (
  (
    exists (
      select 1 from public.cases c
      where c.id = case_id
        and (c.status = 'published' or c.created_by = auth.uid() or public.is_admin())
    )
  )
  and (
    status = 'approved'
    or user_id = auth.uid()
    or public.is_admin()
  )
);

-- Insert: only approved user, only on published case
drop policy if exists "case_comments_insert" on public.case_comments;
create policy "case_comments_insert"
on public.case_comments for insert
with check (
  auth.uid() = user_id
  and public.is_approved_user()
  and exists (
    select 1 from public.cases c
    where c.id = case_id and c.status = 'published'
  )
);

-- Delete: owner or admin
drop policy if exists "case_comments_delete_owner_or_admin" on public.case_comments;
create policy "case_comments_delete_owner_or_admin"
on public.case_comments for delete
using (user_id = auth.uid() or public.is_admin());

-- Admin can hide/unhide comments
drop policy if exists "case_comments_update_admin" on public.case_comments;
create policy "case_comments_update_admin"
on public.case_comments for update
using (public.is_admin())
with check (public.is_admin());

-- =========================
-- audit_logs (admin operations)
-- =========================
create table if not exists public.audit_logs (
  id bigserial primary key,
  user_id uuid references auth.users(id),
  action text not null,
  entity_type text,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created_at on public.audit_logs(created_at desc);

alter table public.audit_logs enable row level security;

drop policy if exists "audit_logs_select_admin" on public.audit_logs;
create policy "audit_logs_select_admin"
on public.audit_logs for select
using (public.is_admin());

drop policy if exists "audit_logs_insert_admin" on public.audit_logs;
create policy "audit_logs_insert_admin"
on public.audit_logs for insert
with check (public.is_admin());

-- =========================
-- Stats view for frontend
-- =========================
create or replace view public.case_stats as
select
  c.id as case_id,
  coalesce(v.view_count, 0) as view_count,
  coalesce(l.like_count, 0) as like_count,
  coalesce(cm.comment_count, 0) as comment_count
from public.cases c
left join (
  select case_id, count(*)::int as view_count
  from public.case_views
  group by case_id
) v on v.case_id = c.id
left join (
  select case_id, count(*)::int as like_count
  from public.case_likes
  group by case_id
) l on l.case_id = c.id
left join (
  select case_id, count(*)::int as comment_count
  from public.case_comments
  where status = 'approved'
  group by case_id
) cm on cm.case_id = c.id;

create or replace view public.cases_with_stats as
select
  c.*,
  s.view_count,
  s.like_count,
  s.comment_count
from public.cases c
left join public.case_stats s
  on s.case_id = c.id;

create or replace view public.case_comments_with_username as
select
  cc.id,
  cc.case_id,
  cc.user_id,
  cc.content,
  cc.status,
  cc.created_at,
  p.username
from public.case_comments cc
left join public.profiles p
  on p.id = cc.user_id;

-- =========================
-- Grants (Postgres privileges)
-- =========================
grant usage on schema public to anon, authenticated;

grant select on public.profiles to anon, authenticated;
grant select on public.cases to anon, authenticated;
grant select, insert, update, delete on public.cases to authenticated;

grant select on public.case_comments to anon, authenticated;
grant insert, delete, update on public.case_comments to authenticated;

grant select on public.case_likes to anon, authenticated;
grant insert, delete on public.case_likes to authenticated;

grant insert on public.case_views to anon, authenticated;
grant execute on function public.log_case_view(uuid, uuid) to anon, authenticated;
grant select on public.case_views to authenticated;

grant select on public.audit_logs to authenticated;
grant insert on public.audit_logs to authenticated;

grant select on public.case_stats to anon, authenticated;
grant select on public.cases_with_stats to anon, authenticated;
grant select on public.case_comments_with_username to anon, authenticated;

grant select on public.tags to anon, authenticated;
grant insert, update, delete on public.tags to authenticated;

grant select on public.industries to anon, authenticated;
grant insert, update, delete on public.industries to authenticated;

grant select on public.case_industries to anon, authenticated;
grant insert, delete on public.case_industries to authenticated;

grant usage, select on all sequences in schema public to anon, authenticated;
