-- Extend the music archive with beat and recording metadata.
alter table public.music_releases
  add column if not exists beat_name text,
  add column if not exists producer text,
  add column if not exists bpm integer,
  add column if not exists musical_key text;

alter table public.music_releases
  drop constraint if exists music_releases_bpm_range_check;

alter table public.music_releases
  add constraint music_releases_bpm_range_check
  check (bpm is null or bpm between 1 and 300);

create index if not exists notes_music_ideas_user_created_idx
  on public.notes (user_id, created_at desc)
  where area = 'music_ideas';
