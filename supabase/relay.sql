-- 릴레이 도전 테이블. Supabase 대시보드 → SQL Editor에 붙여 넣고 한 번 실행한다.
-- 누구나 읽을 수 있고, 로그인한 사람만 자기 이름으로 기여·반박을 남길 수 있다.

create table if not exists relay_challenges (
  id text primary key,
  emoji text not null,
  title text not null,
  goal text not null,
  created_at timestamptz not null default now()
);

create table if not exists relay_barriers (
  id text primary key,
  challenge_id text not null references relay_challenges(id) on delete cascade,
  ord int not null,
  emoji text not null,
  title text not null,
  question text not null
);

create table if not exists relay_contributions (
  id uuid primary key default gen_random_uuid(),
  challenge_id text not null references relay_challenges(id) on delete cascade,
  barrier_id text not null references relay_barriers(id) on delete cascade,
  parent_id uuid references relay_contributions(id) on delete set null,
  author_id uuid not null default auth.uid(),
  author_name text not null check (char_length(author_name) between 1 and 20),
  idea text not null check (char_length(idea) between 1 and 1000),
  level real not null check (level between 0 and 1),
  reason text not null default '',
  remains text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists relay_rebuttals (
  id uuid primary key default gen_random_uuid(),
  challenge_id text not null references relay_challenges(id) on delete cascade,
  contribution_id uuid not null references relay_contributions(id) on delete cascade,
  author_id uuid not null default auth.uid(),
  author_name text not null check (char_length(author_name) between 1 and 20),
  text text not null check (char_length(text) between 1 and 600),
  upheld boolean not null default false,
  penalty real not null default 0 check (penalty between 0 and 0.6),
  reason text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists relay_contributions_challenge on relay_contributions(challenge_id, created_at);
create index if not exists relay_rebuttals_challenge on relay_rebuttals(challenge_id, created_at);

alter table relay_challenges enable row level security;
alter table relay_barriers enable row level security;
alter table relay_contributions enable row level security;
alter table relay_rebuttals enable row level security;

drop policy if exists "read challenges" on relay_challenges;
create policy "read challenges" on relay_challenges for select using (true);
drop policy if exists "read barriers" on relay_barriers;
create policy "read barriers" on relay_barriers for select using (true);
drop policy if exists "read contributions" on relay_contributions;
create policy "read contributions" on relay_contributions for select using (true);
drop policy if exists "read rebuttals" on relay_rebuttals;
create policy "read rebuttals" on relay_rebuttals for select using (true);

drop policy if exists "add own contribution" on relay_contributions;
create policy "add own contribution" on relay_contributions for insert to authenticated
  with check (author_id = auth.uid());
drop policy if exists "add own rebuttal" on relay_rebuttals;
create policy "add own rebuttal" on relay_rebuttals for insert to authenticated
  with check (author_id = auth.uid());

-- 첫 공식 도전
insert into relay_challenges (id, emoji, title, goal) values
  ('hair-washer', '🚿', '머리 감는 기계를 성립시켜라',
   '사람이 고개만 대면 알아서 머리를 감겨 주는 가정용 기계. 막힌 곳을 모두 풀면 성립.')
on conflict (id) do nothing;

insert into relay_barriers (id, challenge_id, ord, emoji, title, question) values
  ('hair-washer:water',   'hair-washer', 0, '💧', '물 대고 빼기', '배관 공사 없이 따뜻한 물을 대고, 쓴 물을 빼려면?'),
  ('hair-washer:safety',  'hair-washer', 1, '🧴', '두피 안전', '화상·눈에 물 들어감·두피 자극 없이 감기려면?'),
  ('hair-washer:clean',   'hair-washer', 2, '💆', '제대로 감기기', '사람 손처럼 거품 내고 헹굼까지 깨끗하게? 긴 머리·곱슬도?'),
  ('hair-washer:hygiene', 'hair-washer', 3, '🧼', '기계 위생', '머리카락·물때·세균이 기계 안에 쌓이지 않으려면?'),
  ('hair-washer:price',   'hair-washer', 4, '💰', '30만원 이하', '부품과 제조를 이 가격 안에 맞출 수 있나?'),
  ('hair-washer:size',    'hair-washer', 5, '📦', '욕실에 들어가는 크기', '보통 집 욕실·세면대에 놓고 치울 수 있나?'),
  ('hair-washer:buyer',   'hair-washer', 6, '🛒', '살 사람', '누가, 왜 돈을 내고 이걸 쓸까? 그냥 손으로 감는 것보다 나은 이유는?')
on conflict (id) do nothing;
