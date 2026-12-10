-- ScolaUjian Supabase PostgreSQL Schema
-- Jalankan SQL ini di Supabase SQL Editor untuk mengaktifkan penyimpanan, Storage gambar, & Realtime

create extension if not exists "pgcrypto";

create table if not exists public.app_settings (
  id text primary key default 'default',
  app_name text not null default 'ScolaUjian',
  school_name text not null default 'SMP Negeri 1 Nusantara',
  logo_data_url text not null default '',
  accent_color text not null default '#1d4ed8',
  block_tab_switch boolean not null default true,
  login_subtitle text not null default 'Masukkan nomor peserta dan password yang tertera pada kartu ujian Anda.',
  updated_at timestamptz not null default now()
);

create table if not exists public.participants (
  id text primary key,
  participant_number text not null unique,
  password text not null,
  full_name text not null,
  class_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_participants_class on public.participants(class_name);

create table if not exists public.exams (
  id text primary key,
  title text not null,
  subject text not null,
  class_name text not null,
  duration_minutes integer not null default 60,
  question_count integer not null default 0,
  max_score integer not null default 100,
  passing_score integer not null default 75,
  status text not null check (status in ('draft', 'active', 'closed')) default 'active',
  shuffle_questions boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.questions (
  id text primary key,
  exam_id text not null references public.exams(id) on delete cascade,
  number integer not null,
  prompt text not null,
  prompt_html text,
  options jsonb not null,
  correct_option text not null check (correct_option in ('A', 'B', 'C', 'D')),
  weight numeric(6,2) not null default 1
);

create index if not exists idx_questions_exam_id on public.questions(exam_id, number);

create table if not exists public.student_attempts (
  id text primary key,
  exam_id text not null references public.exams(id) on delete cascade,
  exam_title text not null,
  participant_id text references public.participants(id) on delete set null,
  participant_number text not null,
  student_name text not null,
  class_name text not null,
  question_order jsonb not null default '[]'::jsonb,
  answers jsonb not null default '{}'::jsonb,
  doubtful_ids jsonb not null default '[]'::jsonb,
  current_question_index integer not null default 0,
  status text not null check (status in ('in_progress', 'submitted', 'timed_out')) default 'in_progress',
  tab_switch_count integer not null default 0,
  is_blocked boolean not null default false,
  blocked_at timestamptz,
  started_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  submitted_at timestamptz,
  earned_weight numeric(8,2),
  total_weight numeric(8,2),
  score numeric(5,2),
  correct_count integer,
  total_questions integer not null default 0,
  passed boolean,
  is_connected boolean not null default false
);

create index if not exists idx_attempts_exam_id on public.student_attempts(exam_id);
create index if not exists idx_attempts_participant_exam on public.student_attempts(participant_number, exam_id);

-- Bucket Storage opsional untuk gambar soal berukuran besar
insert into storage.buckets (id, name, public)
values ('question-images', 'question-images', true)
on conflict (id) do nothing;

-- Aktifkan Supabase Realtime
alter publication supabase_realtime add table public.student_attempts;
alter publication supabase_realtime add table public.exams;
alter publication supabase_realtime add table public.participants;
alter publication supabase_realtime add table public.app_settings;

-- Row Level Security
alter table public.app_settings enable row level security;
alter table public.participants enable row level security;
alter table public.exams enable row level security;
alter table public.questions enable row level security;
alter table public.student_attempts enable row level security;

create policy "Public read settings" on public.app_settings
  for select using (true);

create policy "Public read active exams" on public.exams
  for select using (status = 'active');

create policy "Service role full access settings" on public.app_settings
  for all using (auth.role() = 'service_role');

create policy "Service role full access participants" on public.participants
  for all using (auth.role() = 'service_role');

create policy "Service role full access exams" on public.exams
  for all using (auth.role() = 'service_role');

create policy "Service role full access questions" on public.questions
  for all using (auth.role() = 'service_role');

create policy "Service role full access attempts" on public.student_attempts
  for all using (auth.role() = 'service_role');
