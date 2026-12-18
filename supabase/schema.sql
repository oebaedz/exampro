-- ScolaUjian Supabase PostgreSQL Schema (Prefix: exa_)
-- Jalankan SQL ini di Supabase SQL Editor untuk mengaktifkan penyimpanan penuh & Realtime

create extension if not exists "pgcrypto";

create table if not exists public.exa_setting (
  id text primary key default 'default',
  app_name text not null default 'ScolaUjian',
  school_name text not null default 'SMP Negeri 1 Nusantara',
  logo_data_url text not null default '',
  accent_color text not null default '#1d4ed8',
  block_tab_switch boolean not null default true,
  tab_switch_limit integer not null default 1,
  show_score_to_student boolean not null default true,
  show_review_to_student boolean not null default false,
  login_subtitle text not null default 'Masukkan nomor peserta dan password yang tertera pada kartu ujian Anda.',
  admin_passcode text not null default 'ADMIN2026',
  schedule_document_title text not null default 'JADWAL PELAKSANAAN UJIAN',
  signer_city text not null default '',
  signer_title text not null default 'Kepala Sekolah',
  signer_name text not null default '',
  signer_nip text not null default '',
  updated_at timestamptz not null default now()
);

-- Pastikan kolom terbaru ada jika tabel sudah dibuat sebelumnya
alter table public.exa_setting
  add column if not exists tab_switch_limit integer not null default 1;
alter table public.exa_setting
  add column if not exists show_score_to_student boolean not null default true;
alter table public.exa_setting
  add column if not exists show_review_to_student boolean not null default false;
alter table public.exa_setting
  add column if not exists admin_passcode text not null default 'ADMIN2026';
alter table public.exa_setting
  add column if not exists schedule_document_title text not null default 'JADWAL PELAKSANAAN UJIAN';
alter table public.exa_setting
  add column if not exists signer_city text not null default '';
alter table public.exa_setting
  add column if not exists signer_title text not null default 'Kepala Sekolah';
alter table public.exa_setting
  add column if not exists signer_name text not null default '';
alter table public.exa_setting
  add column if not exists signer_nip text not null default '';

create table if not exists public.exa_participants (
  id text primary key,
  participant_number text not null unique,
  password text not null,
  full_name text not null,
  class_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_exa_participants_class on public.exa_participants(class_name);

create table if not exists public.exa_exams (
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
  camera_mode text not null check (camera_mode in ('off', 'optional', 'required')) default 'off',
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  created_at timestamptz not null default now()
);

alter table public.exa_exams
  add column if not exists scheduled_start timestamptz;
alter table public.exa_exams
  add column if not exists scheduled_end timestamptz;
alter table public.exa_exams
  add column if not exists camera_mode text not null check (camera_mode in ('off', 'optional', 'required')) default 'off';

create table if not exists public.exa_questions (
  id text primary key,
  exam_id text not null references public.exa_exams(id) on delete cascade,
  number integer not null,
  prompt text not null,
  prompt_html text,
  options jsonb not null,
  correct_option text not null check (correct_option in ('A', 'B', 'C', 'D')),
  weight numeric(6,2) not null default 1
);

create index if not exists idx_exa_questions_exam_id on public.exa_questions(exam_id, number);

create table if not exists public.exa_attempts (
  id text primary key,
  exam_id text not null references public.exa_exams(id) on delete cascade,
  exam_title text not null,
  participant_id text references public.exa_participants(id) on delete set null,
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
  is_connected boolean not null default false,
  snapshot_count integer not null default 0,
  camera_warning text
);

alter table public.exa_attempts
  add column if not exists snapshot_count integer not null default 0;
alter table public.exa_attempts
  add column if not exists camera_warning text;

create index if not exists idx_exa_attempts_exam_id on public.exa_attempts(exam_id);
create index if not exists idx_exa_attempts_participant_exam on public.exa_attempts(participant_number, exam_id);

create table if not exists public.exa_snapshots (
  id text primary key,
  attempt_id text not null references public.exa_attempts(id) on delete cascade,
  exam_id text not null references public.exa_exams(id) on delete cascade,
  storage_path text,
  trigger text not null,
  captured_at timestamptz not null default now(),
  question_index integer not null default 0,
  is_dark boolean not null default false
);

create index if not exists idx_exa_snapshots_attempt on public.exa_snapshots(attempt_id, captured_at desc);
create index if not exists idx_exa_snapshots_exam on public.exa_snapshots(exam_id);

-- Bucket Storage opsional untuk gambar soal berukuran besar
insert into storage.buckets (id, name, public)
values ('exa-question-images', 'exa-question-images', true)
on conflict (id) do nothing;

-- Bucket Storage privat untuk snapshot kamera pengawas (khusus admin)
insert into storage.buckets (id, name, public)
values ('exa-proctor-snapshots', 'exa-proctor-snapshots', false)
on conflict (id) do nothing;

-- Aktifkan Supabase Realtime pada tabel exa_*
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'exa_attempts'
  ) then
    alter publication supabase_realtime add table public.exa_attempts;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'exa_exams'
  ) then
    alter publication supabase_realtime add table public.exa_exams;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'exa_participants'
  ) then
    alter publication supabase_realtime add table public.exa_participants;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'exa_setting'
  ) then
    alter publication supabase_realtime add table public.exa_setting;
  end if;
end $$;

-- Row Level Security (ketat: password peserta, kunci jawaban, & sesi dilindungi di server)
alter table public.exa_setting enable row level security;
alter table public.exa_participants enable row level security;
alter table public.exa_exams enable row level security;
alter table public.exa_questions enable row level security;
alter table public.exa_attempts enable row level security;
alter table public.exa_snapshots enable row level security;

drop policy if exists "Public read exa_setting" on public.exa_setting;

drop policy if exists "Public read active exa_exams" on public.exa_exams;
create policy "Public read active exa_exams" on public.exa_exams
  for select using (status = 'active');

drop policy if exists "Service role full access exa_setting" on public.exa_setting;
create policy "Service role full access exa_setting" on public.exa_setting
  for all using (auth.role() = 'service_role');

drop policy if exists "Service role full access exa_participants" on public.exa_participants;
create policy "Service role full access exa_participants" on public.exa_participants
  for all using (auth.role() = 'service_role');

drop policy if exists "Service role full access exa_exams" on public.exa_exams;
create policy "Service role full access exa_exams" on public.exa_exams
  for all using (auth.role() = 'service_role');

drop policy if exists "Service role full access exa_questions" on public.exa_questions;
create policy "Service role full access exa_questions" on public.exa_questions
  for all using (auth.role() = 'service_role');

drop policy if exists "Service role full access exa_attempts" on public.exa_attempts;
create policy "Service role full access exa_attempts" on public.exa_attempts
  for all using (auth.role() = 'service_role');

drop policy if exists "Service role full access exa_snapshots" on public.exa_snapshots;
create policy "Service role full access exa_snapshots" on public.exa_snapshots
  for all using (auth.role() = 'service_role');
