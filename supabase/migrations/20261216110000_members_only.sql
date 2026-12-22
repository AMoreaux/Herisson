-- Retire the album without deleting any existing records or files.
-- Apply before opening sign-ups. Do not edit historical migrations.
begin;
update storage.buckets set public = false where id = 'photos';
revoke all on public.photos from public, anon, authenticated;
drop policy if exists "photos_select_all" on public.photos;
drop policy if exists "photos_select_own" on public.photos;
drop policy if exists "photos_insert_own" on public.photos;
drop policy if exists "photos_update_own" on public.photos;
drop policy if exists "photos_delete_own" on public.photos;
drop policy if exists "photos_objects_select_public" on storage.objects;
drop policy if exists "photos_objects_select_own" on storage.objects;
drop policy if exists "photos_objects_insert_own" on storage.objects;
drop policy if exists "photos_objects_update_own" on storage.objects;
drop policy if exists "photos_objects_delete_own" on storage.objects;

drop policy if exists "monde-maladeta: anon receive" on realtime.messages;
drop policy if exists "monde-maladeta: anon send broadcast" on realtime.messages;
commit;
