# Private split detour entry from Admin

This public /admin link is not sign-in, permission, or a replacement for the ordinary “วาดทางเลี่ยงใหม่บนแผนที่” action. No auth token, draft data, or photo crosses the Pages origin. The link appears in the detour registry only after a qualified build receives `NEXT_PUBLIC_HDMS_OWNER_SPLIT_EDITOR_READY_ORIGIN`. It opens an ordinary top-level private Site document with no referrer, no iframe, no preload, and no runtime probe.

## Activation gate

- Keep the ready-origin build setting unset in ordinary Pages. The actual private destination is intentionally absent from source, test fixtures, workflow variables, and the disabled bundle. The code accepts only the approved editor hostname class with a canonical HTTPS root. Namespace selection still belongs to the approved release configuration, not this parser or the user.
- Before passing the approved destination to the Pages build, verify the destination is owner-only, native positive owner sign-in and non-owner/anonymous deny, private writer and private four-slot media, no public draft, and reviewed rollback. Then verify exact CI, deployed commit, and the top-level link starting on /admin desktop and touch. Do not use the current read-only sample page as release evidence.

## Real-site synthetic smoke and narrow cleanup

Do not create a real-site draft until a supported, authorized **exact-record-only** cleanup is established and passed in disposable QA. The current broker draft contract has no general delete action. Use one uniquely tagged synthetic record and record the returned opaque draft ID, its fixture tag, and the exact persisted object keys for its four test photos. Before deletion re-read and match both exact ID and tag, DRAFT status, and scoped private slot keys; if any match or authorization is missing, abort. Never use wildcard, lookalike/name prefix, or a broad retention sweep. Verify the sample never appears in citizen data, then verify that only those specific draft and photo references are absent in private list/read/media after cleanup. Do not expose a new general-delete control for this smoke.
