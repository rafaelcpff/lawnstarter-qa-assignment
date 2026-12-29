# Conventions
- Folder: tests/e2e/<area>/<flow>.spec.ts, tests/pages/*.ts, tests/fixtures/*.ts
- Tags: @gate (PR blocking, <=3 min total), @regression, @negative, plus @<area>
- Naming: `test('<actor> <outcome>')`
- Assertions: web-first only; assert outcome on the final page (e.g. services list contains the new service)
- One flow per spec; no shared state between tests; each test creates its own user
- CI: retries=1 only; trace on first retry/failure
