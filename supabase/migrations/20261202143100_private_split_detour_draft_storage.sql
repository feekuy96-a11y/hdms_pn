-- Separate private bucket; no changes to existing object grants or buckets.
-- Rollback: disable the new Edge writer and leave private objects inaccessible;
-- never delete photos from the existing (or this new) bucket during rollback.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('hdms-split-detour-drafts-private','hdms-split-detour-drafts-private',false,2097152,
        array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;
do $$
begin
  if not exists (select 1 from storage.buckets
    where id='hdms-split-detour-drafts-private' and public=false and file_size_limit=2097152
      and allowed_mime_types=array['image/png','image/jpeg','image/webp']) then
    raise exception 'Unexpected split draft storage bucket configuration';
  end if;
end $$;

-- Deny both direct writes and reads by guest/browser roles even if an existing
-- permissive storage policy is broader than intended. Other buckets unaffected.
drop policy if exists hdms_private_split_draft_objects on storage.objects;
create policy hdms_private_split_draft_objects on storage.objects as restrictive
for all to public using (bucket_id <> 'hdms-split-detour-drafts-private')
with check (bucket_id <> 'hdms-split-detour-drafts-private');
