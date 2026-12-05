# Focus commissioning package (review before apply)

This candidate stacks only on #319. Disabled defaults. Nothing here changes the existing
`hdms-api`, public write grants, existing sessions, legacy data, or an account's existing role.
No split draft link or historic point import. The operator's one Save publishes only the
selected, validated point and its direction, with the existing Supabase session.

## Executable order

1. Review required CI and the isolated commissioning checks for this exact SHA. Run the metadata-only preflight in the authorized catalog console:
   `psql -XAtq -v ON_ERROR_STOP=1 -f tools/focus-commissioning/preflight.sql`.
   Do not install when `shape_ok` is false. A true result checks required graph columns,
   function presence, and installer name collisions only; review the reported eligibility
   definition, RLS policies and trigger metadata and compare against the active contract.
   No account or operational rows are accessed by the preflight. Confirm that eligibility depends only on the four captured relations
   and that import/restore never disables the new triggers, including replication mode.
   Check lock time and volume of graph updates on staging. If the actual graph or current
   privileges differ, stop; do not apply this SQL or add broad grants to make it pass.
2. During an agreed quiet period apply only the review artifact
   `tools/focus-commissioning/install.sql` using the migration administrator, with
   `psql -X -v ON_ERROR_STOP=1 -f tools/focus-commissioning/install.sql` via an already
   securely configured connection. It must be one transaction and acquires
   short bounded locks on four relations. Do not also apply #319 reference SQL or run
   a bulk schema push. Coverage begins at this empty-slot cutover. Existing private and
   citizen-visible datasets are neither copied nor rewritten. The generated graph triggers
   are `ALWAYS`; losing any of eight triggers makes the witness unavailable. A privileged
   writer must not toggle or replace a trigger mid-commission.
3. Provision the two NOLOGIN roles as separate credentials only in the authorized owner
   environment: `hdms_focus_runtime` and `hdms_focus_reader`. No new membership in
   elevated roles, no inherited agency roles, no SERVICE or postgres connection string.
   Compare effective grants (including any PUBLIC grants) and verify `current_user` and
   database/connection identity on each transport in staging. Use TLS certificate and host
   verification with session-safe Supabase transport; do not weaken TLS. Put the distinct
   DSNs in project-scoped Edge secrets `HDMS_FOCUS_WRITER_DATABASE_URL` and
   `HDMS_FOCUS_READER_DATABASE_URL` using a safe secret-entry path; never paste into chat,
   SQL history, build variables, or shell command line. Put the current project's
   **publishable** Auth key in `HDMS_FOCUS_AUTH_PUBLISHABLE_KEY`; set exact HTTPS website
   origin (not URL with a path) in `HDMS_FOCUS_WEB_ORIGIN`. Leave both Edge feature flags unset.
4. Authorized admin gives the already verified operator **only** the additional
   trusted metadata capability `hdms_focus_operator=true`, preserving existing app metadata,
   and one reviewed `hdms_focus_direct.owner_scope` row per intended published route/direction.
   No default/wildcard ownership, no fake authorization, no duplicate login page. This
   is deployment-only work; SQL and source do not create any operator grants.
5. Use exact checked-out commit and verify `supabase functions deploy --help` first.
   Deploy `supabase functions deploy hdms-owner-focus-turns --project-ref <approved-project>`
   and `supabase functions deploy hdms-public-confirmed-turns --project-ref <approved-project>`.
   Their per-function `verify_jwt=false` is intentional: the citizen GET is read-only
   with separate SQL credentials. Both functions share the project's Edge runtime secret trust boundary;
   separate SQL roles do not isolate a compromised Edge runtime. All owner requests are verified by Supabase Auth
   in the function before touching PostgreSQL. Confirm initially off. Enable the
   Edge owner/public flags `HDMS_FOCUS_OWNER_ENABLED=1` and `HDMS_FOCUS_PUBLIC_ENABLED=1`
   only after reviewing the effective staging paths. Verify no credentials in Responses.
6. The integration intentionally leaves the production Pages workflow and settings unchanged.
   After approval, make a separate reviewed Pages change to wire both existing opt-in flags
   to the authorized release configuration. Do not assume a repository variable alone works.
   Publish the bundled controls only after the server-side checks above. CI → Pages deploy on canonical main; confirm exact
   production asset release. Initial public result must be empty without a new authorized
   Save. The owner personally enters/verifies the real point using the existing Focus
   screen; no test records presented to citizens. A stale version, mismatching direction,
   revoked scope, invalid coordinates, missing coverage, or runtime error must not publish.

Revoke the affected scope or disable both server flags first to contain an incident.
Also remove `HDMS_DIRECT_FOCUS_RELEASE` and redeploy the previous known-good Pages
release. Keep private tables/stamps and receipts for diagnosis: do not drop/reinitialize
them as rollback. A revoked operator cannot save; withdrawal of an already published
valid receipt is a separate visibility change and must be explicitly commissioned.

Private application reads use coherent REPEATABLE READ transactions, writes SERIALIZABLE;
the DB adapter never retries an unknown commit. Candidate SQL records detour, legacy/linked
flood status, event association membership, and all relevant old/new keys in the same
write transaction. In the digest, `0` is a baseline only after the unique coverage generation
and eight triggers have been checked. A joined event row itself is not a dependency in the
verified graph: rows join through links and segments. Caps: 32 links, 32 segments/event,
256 total; over-cap or missing references hide the affected receipt. Conservative graph
stamps intentionally expire approvals after changes in matching relations. It does not
expire the unrelated fixture route.
