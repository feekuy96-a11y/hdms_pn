# Staff Longdo QA: opt-in deployment gate

The route preview must be off in the default builds. Its enable flag is not authentication.
Use an existing access-controlled QA deployment (not the production site, not GitHub Pages);
use non-production non-writable sample data and verify the existing hosting access boundary before any deployment.
Do not change production/build defaults, credential grants, or authentication for this task.

- Loopback fixture: flag NEXT_PUBLIC_HDMS_LONGDO_GEOMETRY_FIXTURE=1, existing localhost only; never the provider.
- Authorized live QA candidate: explicitly configure NEXT_PUBLIC_HDMS_LONGDO_STAFF_PREVIEW=1,
  NEXT_PUBLIC_HDMS_LONGDO_STAFF_PREVIEW_ORIGIN (canonical HTTPS origin, no slash/path),
  and NEXT_PUBLIC_HDMS_LONGDO_STAFF_PREVIEW_KEY (an existing approved browser-restricted key
  for that exact origin with Routing GeoJSON and map imagery enabled). Never fall back to a shared map key.
  Keep the key hidden in workflow UI; it is browser-delivered on the restricted preview, not a private server secret.
- Set previewKey only when the compile-time opt-in is true; verify default static output does not contain it.
- The explicit calculate action sends only the requested A/B coordinates and necessary official routing parameters.
  Check independent direction calculations, official geometry/imagery together, numbered start/action/end, straight words without pins,
  and provider refusal without fallback imagery. Clear and reopen; confirm no save, publish, upload, draft-persistence,
  or writes in this QA flow. Do not publish generated GeoJSON without separate long-term provider permission.
- Same UI on a different URL/port and the production origin must remain off even with the variable set in that preview bundle.
- Current approved origin, existing hosting access boundary, and eligible key have not been verified; do not try live routing or deploy.

The branch is deliberately view-only: choosing an alternative never loads Longdo geometry into an editable or savable HDMS form. The own-data draft remains editable; changing it, changing direction, or clearing the preview discards the transient candidate. For a two-way draft explicitly selected as SHARED in this form, B→A may request an independent Longdo calculation from B to A using the swapped draft endpoints. It never reverses an earlier provider result. A separately recorded reverse path takes precedence. Incomplete divided, unknown, and one-way cases never borrow endpoints. Up to three eligible provider alternatives are shown; an unavailable/invalid candidate is never replaced with a made-up route.

[Longdo API terms, §§1.2 and 1.6](https://map.longdo.com/api/terms/) allow routing results for display on provider map imagery unless permission explicitly extends further. Obtain explicit provider permission for adoption, editing, storage, and redistribution before implementing any “use this route” control. Do not submit a test route to production.

Local contracts:
```sh
node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/local/longdo-staff-{preview-origin,route-options}.test.mts
```

Before opening a Ready PR: run the Pages static build first with defaults, then a separate loopback fixture build; verify the production build does not visibly enable the tool and no live preview key is embedded. In admin detours choose a valid editable draft and test A→B, B→A, forward-only and reverse-only separately. Select alternatives by mouse/touch/keyboard, edit the independent draft and verify the previous selection clears, confirm no request leaks until explicit calculation, and verify disabled reverse cannot be requested. Use a wholly separate approved private QA hosting target and licensed key for provider smoke tests.
