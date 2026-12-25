# Roadmap to the 0.2.0 release candidate

Status: **alpha; not production-ready**

Version: `0.2.0` prepared on `main`, unpublished; `0.1.2` is the published release.

Last reviewed: 2026-12-25

This is the only roadmap and the only status page for this package. It does not
authorize publishing: every npm release needs the maintainer's explicit approval.

## Who it is for

A developer who maintains a React component library in Storybook 10 or 11 and
wants to try several of their own components together without writing a
throwaway story. They install the package, compose a layout, run it, and recover
from mistakes without reading this package's source.

Demand is unknown. `0.1.2` has about 19 downloads a week and no reported
dependents, and no one outside the project has opened an issue. Downloads can be
automated, so they are not evidence of use.

## Principles

- **Stable before larger.** Until `0.2.0` ships, only defects, evidence, and
  contract decisions go in.
- **Small.** A dependency or a public export needs a use that nothing already
  here covers.
- **Modular.** Parsing, persistence, the editor, and the UI stay separate
  modules. A design system replaces the UI through the adapter, not by forking.
- **Saved work is safe.** Opening, upgrading, or idling never overwrites a
  workspace. Only an edit, a transfer, or a confirmed Reset does.

## Now: fix what a review of the whole package found

An architecture, product, and UX review on 2026-12-25 reproduced defects that
the earlier "P0 complete" status had missed. Each has a regression test.

| Area | Outcome | Issue |
| --- | --- | --- |
| Run and line endings | A valid draft always runs; CRLF source loads | #72 |
| Saved work | Unreadable data is kept, and an idle tab never writes over another tab | #73 |
| Prop insertion | A prop always lands inside its component's tag, as valid JSX | #74 |
| Layout, keyboard, contrast | The sandbox works in the normal Storybook shell and at 400% zoom | #75 |

Gate: the four issues are closed and CI passes on `main`.

## Next: prove the package as people receive it

1. CI packs the package, installs the tarball into a separate Storybook, builds
   it, and imports every public entry point.
2. The packed consumer loads one copy of React.
3. The Chromium core flow runs on Storybook 10 and 11, not only on 11.
4. The published code ships with the license notices it needs, or does not
   bundle third-party code.
5. The API and storage contract is accepted as alpha-stable (#30).

Gate: all five hold on one commit. That commit and its tarball are the release
candidate (#31). There is no separate npm prerelease.

## Then: release 0.2.0

1. A person checks the release candidate: screen-reader announcements and focus,
   browser zoom, a private window in Safari, and one real phone (#29). A later
   change to runtime code repeats the checks it affects.
2. The maintainer approves publishing. A `v0.2.0` tag on that commit publishes
   it with provenance.
3. A clean project installs `0.2.0` from npm and runs the quick start.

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

## Left out of 0.2.0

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
