# Closure intake (candidate, disabled by default)

The existing `/admin/` gains one opt-in **แจ้งปิดการจราจร** entry. Login-free save
returns only `ส่งข้อมูลแล้ว`; map uses the just-saved browser data, not a queue
read. The line is a contributor-supplied segment (add bends on the map); it is
explicitly unverified, not a routed or official closure. The existing public
map continues showing its existing verified projection only.

The same browser can restore/edit/remove its latest pending submission.
A 32-byte Web Crypto capability is stored on that browser as a secret, never
displayed or sent in URLs. The isolated Edge endpoint accepts bounded JSON via
POST and hashes the secret before storage. Updates/hide/restore require the exact capability and revision. Hiding removes
only the browser preview and marks the private entry; the payload is retained
for the same-browser undo, and no one gains additional read access. There is no server-side list or read endpoint, no
publication action, and no permission changes to existing tables. Don't use
the report form on an untrusted shared browser. Clearing browser storage means
losing local control. No anonymous upload, production private photo use, or staff workflow was added.
Isolated CI only: A/B photo previews reuse the two attachment slots share with staff, accept JPEG/PNG/WebP up to 512 KB each, one local decode at a time. Preview images remain in the browser tab and are not sent in JSON. Anonymous upload stays disabled in any normal build. The rate cap is 30 new entries per 15 minutes and a 1,000
row quarantine cap; an operator must establish review/retention before enabling.
Exact client rounding/limits are in the shared contract. No live test rows.

For separately authorized hosting only: apply the new migration, deploy only
`hdms-closure-intake` with gateway JWT disabled (the old `hdms-api` is untouched),
set `HDMS_CLOSURE_INTAKE_ORIGIN` to the exact allowed origin and enable
`HDMS_CLOSURE_INTAKE_ENABLED=1` only once the queue owner/retention and intake
capacity are accepted. Build the frontend with
`NEXT_PUBLIC_HDMS_CLOSURE_INTAKE_ENABLED=1`. For rollback, turn off the Edge
setting first, rebuild Pages with the frontend flag off; don't delete data.
Do not enable anon table grants, third-party uploads or auto-publication.
