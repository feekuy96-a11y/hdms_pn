create role anon;
create role authenticated;
create role service_role;
create table public.doh_detour_routes(id text primary key,direction_mode text,geometry_revision bigint,
 description text,is_active boolean,deleted_at timestamptz,coordinates_json jsonb,
 reverse_coordinates_json jsonb,flood_id_ref text);
create table public.doh_flood_routes(id text primary key,is_active boolean,deleted_at timestamptz);
create table public.doh_event_segments(event_id uuid,flood_id text,primary key(event_id,flood_id));
create table public.doh_event_detour_links(event_id uuid,detour_id text,event_direction text,recommendation text,
 primary key(event_id,detour_id,event_direction));
create function public.doh_detour_has_active_event_link(text,boolean) returns boolean
language sql stable as $$ select exists(select 1 from public.doh_event_detour_links l
 join public.doh_event_segments s using(event_id) join public.doh_flood_routes f on f.id=s.flood_id
 where l.detour_id=$1 and l.recommendation in ('PENDING','RECOMMENDED') and f.deleted_at is null and (not $2 or f.is_active)) $$;
alter table public.doh_detour_routes enable row level security;
alter table public.doh_flood_routes enable row level security;
alter table public.doh_event_detour_links enable row level security;
alter table public.doh_event_segments enable row level security;
insert into public.doh_detour_routes(id,is_active,direction_mode,geometry_revision) values
 ('fixture-a',true,'TWO_WAY',1),('fixture-b',true,'TWO_WAY',1);
