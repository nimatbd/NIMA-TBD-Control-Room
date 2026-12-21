-- Store full song lyrics separately from short release notes.
alter table public.music_releases
  add column if not exists lyrics text not null default '';

-- Completion is an explicit artist-controlled decision; never infer it from text length.
alter table public.music_releases
  add column if not exists is_complete boolean not null default false;

create index if not exists music_releases_user_complete_idx
  on public.music_releases (user_id, is_complete, created_at desc);
