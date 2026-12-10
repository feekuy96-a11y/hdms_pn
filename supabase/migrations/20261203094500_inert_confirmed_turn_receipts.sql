begin;

-- Inert prerequisite only: no production data backfill, policy, app/Edge integration,
-- callable function, cross-schema grant, or dependency on a legacy detour table.
create schema hdms_turn_publication;
revoke all on schema hdms_turn_publication from public, anon, authenticated, service_role;

create table hdms_turn_publication.review_receipts (
  public_detour_id text not null check (public_detour_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check (direction in ('FORWARD', 'REVERSE')),
  review_version bigint not null check (review_version between 1 and 9007199254740991),
  review_state text not null check (review_state in ('REVIEWED', 'WITHDRAWN')),
  public_revision text,
  staff_draft_id text,
  staff_context_fingerprint text,
  approved_turns jsonb,
  updated_at timestamptz not null default statement_timestamp(),
  primary key (public_detour_id, direction),
  constraint reviewed_needs_exact_context_or_empty_tombstone check (
    (review_state = 'WITHDRAWN' and public_revision is null and staff_draft_id is null
      and staff_context_fingerprint is null and approved_turns is null)
    or
    ((review_state = 'REVIEWED' and public_revision ~ '^[0-9a-f]{64}$'
      and staff_draft_id ~ '^D2-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      and staff_context_fingerprint ~ '^[0-9a-f]{64}$'
      and (case when jsonb_typeof(approved_turns) = 'array'
        then jsonb_array_length(approved_turns) between 1 and 60 else false end)) is true)
  )
);
revoke all on table hdms_turn_publication.review_receipts from public, anon, authenticated, service_role;
alter table hdms_turn_publication.review_receipts enable row level security;
alter table hdms_turn_publication.review_receipts force row level security;

commit;
