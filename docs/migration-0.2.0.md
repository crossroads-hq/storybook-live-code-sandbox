# Migrating to 0.2.0

One change needs new code: `addStoryToSandboxStorage` from the `storybook-live-code-sandbox/storage`
subpath is asynchronous. If you do not import that subpath, upgrading needs no code change.
Persisted workspaces are unaffected: storage is still at version 3 and still migrates versions 1
and 2 on read.

The peer ranges now have upper limits: React and React DOM `>=18 <20`, and Storybook `>=10 <12`.
A newer major needs a release of this package that has been tested with it.

Some behavior also changed:

- Saved data that this version cannot read is kept, and nothing is saved until the person chooses
  Reset. `0.1.x` replaced it with an empty workspace.
- A saved payload without `lastSuccessfulCode` opens with an empty preview instead of running its
  draft.
- Windows line endings in source become `\n`.
- The default search field filters and no longer inserts when the typed text matches a name.
  Adapters still receive `options` and `onOptionSelect`.
- The Run button is no longer disabled while a run is in progress, so it keeps keyboard focus.
- Checkpoint button names include the time.
- In the narrow layout, inserting a component opens Code and a successful run opens Preview.
- CodeMirror and `react-live` are no longer copied into the package. They install as ordinary
  dependencies, as `package.json` already declared.
- Several root helpers are deprecated. See the
  [compatibility policy](./COMPATIBILITY.md).

## Why

The subpath re-exported the transfer function from the module that imports the CodeMirror JSX
parser at module scope. Every Docs page that wired story transfer therefore loaded that parser on
page load, pulling a 441 kB chunk, of which the parser alone measures 343 kB minified and 116 kB
gzipped. The parser is only needed when a transfer actually runs.

The subpath is now a shell that imports the parser on first transfer. `dist/storage.js` is
under 1 kB, and the parser arrives only when a story is really sent to the sandbox.

## What changed

The function returns a promise and rejects instead of throwing synchronously.

Before:

```ts
import { addStoryToSandboxStorage } from "storybook-live-code-sandbox/storage";

function sendToSandbox(code: string, storyName: string) {
  try {
    addStoryToSandboxStorage({
      channel: addons.getChannel(),
      code,
      storageKey: "my-library-live-code-sandbox",
      storyName,
    });
  } catch (error) {
    reportFailure(error);
  }
}
```

After:

```ts
import { addStoryToSandboxStorage } from "storybook-live-code-sandbox/storage";

async function sendToSandbox(code: string, storyName: string) {
  try {
    await addStoryToSandboxStorage({
      channel: addons.getChannel(),
      code,
      storageKey: "my-library-live-code-sandbox",
      storyName,
    });
  } catch (error) {
    reportFailure(error);
  }
}
```

The input and the resolved value are unchanged: the same `AddStoryToSandboxInput`, and the updated
`LiveCodeSandboxStorage`.

Call it from an event handler and handle the rejection. An unhandled rejection is the one way this
change can fail quietly, because a synchronous `try`/`catch` that used to catch the throw will no
longer see it:

```ts
<button onClick={() => { void sendToSandbox(code, storyName); }}>Send to sandbox</button>
```

## Rejection reasons

The rejection carries the messages the synchronous version threw, and two new ones:

| Message | Cause |
| --- | --- |
| `Story source is unavailable.` | Empty or whitespace-only source, or no `window`. |
| `Sandbox storage is unavailable.` | The browser refused access to the store. |
| `Saved sandbox data cannot be read.` | The saved workspace is damaged or from a newer version. It is left unchanged. |
| `The open sandbox has changes that could not be saved.` | A workspace open on the same page could not store its draft, and the transfer would have replaced it. |
| `Sandbox storage quota was exceeded.` | The write exceeded the available quota. |
| `No safe top-level insertion point is available.` | The saved cursor is not at a position where a top-level insertion is safe. |

The workspace is left unchanged in every rejection case, and nothing is announced to listeners.

## What did not change

The synchronous export from the package root still works. It is deprecated, because one name with
two behaviors is easy to import by mistake.

Version pinning is worth a look while you are here. Under this package's
[compatibility policy](./COMPATIBILITY.md) a breaking change moves the minor position before 1.0,
so `^0.2.0` will not pick up `0.3.0`.
