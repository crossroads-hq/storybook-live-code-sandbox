# Roadmap

Status: **alpha; not production-ready**

Version: `0.2.1`, published on npm 2026-12-27 from `ac5449a` (tag `v0.2.1`).
`0.2.2` is prepared and not published.

Last reviewed: 2026-12-27

This is the only roadmap and the only status page for this package. It does not
authorize publishing: every npm release needs the maintainer's explicit approval.

## Who it is for

A developer who maintains a React component library in Storybook 10 or 11 and
wants to try several of their own components together without writing a
throwaway story. They install the package, compose a layout, run it, and recover
from mistakes without reading this package's source.

Demand is unknown. Before `0.2.0` the package had about 19 downloads a week and no reported
dependents, and no one outside the project has opened an issue. Downloads can be
automated, so they are not evidence of use.

## Principles

- **Stable before larger.** Until the human checks in #29 are done, only defects,
  evidence, and contract decisions go in.
- **Small.** A dependency or a public export needs a use that nothing already
  here covers.
- **Modular.** Parsing, persistence, the editor, and the UI stay separate
  modules. A design system replaces the UI through the adapter, not by forking.
- **Saved work is safe.** Opening, upgrading, or idling never overwrites a
  workspace. Only an edit, a transfer, or a confirmed Reset does.

## Done: fix what a review of the whole package found

An architecture, product, and UX review on 2026-12-25 reproduced defects that
the earlier "P0 complete" status had missed: stuck runs and CRLF source (#72),
lost work (#73), misplaced props (#74), and layout, keyboard, and contrast
problems (#75). #76 fixed them, with regression tests.

## Done: release 0.2.0

CI installs the packed tarball into a separate Storybook, imports every entry
point, checks the types, builds it, and runs the Chromium tests on Storybook 10.6
with React 18 and on Storybook 11.1 with React 19. The release run packed the
tarball, tested it on Storybook 11.1, and published that file with provenance
(#31). Downloaded from npm, it passed the same checks and Chromium tests in both
setups. The maintainer approved publishing it as an alpha (#30) before the human
checks below.

## Now: check it by hand

A person checks the published version: screen-reader announcements and focus,
browser zoom, a private window in Safari, and one real phone (#29). Fixes go out
as `0.2.x` patches. A later change to runtime code repeats the checks it affects.

A Chromium session on 2026-12-27 checked the npm version of `0.2.0` at 200% and
400% zoom, by keyboard, at phone size with touch, with storage blocked, and with
axe. It found that inserted code could be out of view at 400% zoom (#81), which
`0.2.1` fixes. It used no screen reader, Safari, or real phone, so #29 stays
open for those.

The quick start was also followed in a new Vite and Storybook 11.1 project with
`0.2.1`. It works. `0.2.2` fixes what got in the way (#83).

## Releasing

1. All checks pass on the exact commit on `main`, and the maintainer approves
   publishing that version.
2. A GitHub release with a new `v*` tag on that commit starts `publish.yml`. The
   npm package must list this repository and `publish.yml` as a trusted
   publisher. npm can report a mismatch as `E404` on upload; correct the
   setting and re-run the failed job. Never move the tag.
3. A clean project installs the version from npm, and the browser tests pass.

If a release is bad, deprecate that version on npm with a message that names the
version to use, and publish a fix as a new patch.

## Later

Review the direction 90 days after the release.

- **Continue** if one outside person reports real use, or a maintained project
  uses the sandbox repeatedly.
- **Maintain only** if neither happens: compatibility and security fixes.
- **Stop** if the core flow needs a rewrite, or a maintained alternative covers
  composing from a component picker on current Storybook.

Watching two or three component-library developers follow the quick start would
inform this more than any metric here. It does not block the release.

## Not planned

Editing outside Storybook, sharing links, merging concurrent edits, hooks or
full-program execution, running untrusted code, and new adapters.

## Known limits

- On wide screens the code and preview panes are exposed as tab panels although
  their tab list is hidden.
- Concurrent edits do not merge. The last tab to save wins.
- What the preview can and cannot run is recorded in `docs/preview-model.md`.

## Evidence

Counts and results come from CI on the commit in question, not from this page.

- `npm run release:check`: unit tests, build, size budgets, contract validation,
  and `npm pack --dry-run`.
- `npm run test:browser`: Chromium, Firefox, WebKit, and a 390 by 844 pixel
  Chromium viewport.
- The CI matrix: Storybook 10 with React 18 on Node 20, and Storybook 11 with
  React 19 on Node 22.
- Human checks: recorded in #29 with the commit they cover.
