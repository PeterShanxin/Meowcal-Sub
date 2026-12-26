# User flows

A user flow shows every screen that a person can meet on the way to one goal. It
has the main path, the choices, and the problems. Use it to see the app as a new
user does.

| Flow | Goal | Data | Chart |
| --- | --- | --- | --- |
| First run | The first translated subtitle | [`first-run.json`](first-run.json) | [`first-run.md`](first-run.md) |
| Daily use | Two films watched, and the app put away | [`daily-use.json`](daily-use.json) | [`daily-use.md`](daily-use.md) |
| Settings | Every setting that a person can change | [`settings.json`](settings.json) | [`settings.md`](settings.md) |
| Updates | The new version translates | [`updates.json`](updates.json) | [`updates.md`](updates.md) |
| Trouble and feedback | A report that the makers received | [`trouble.json`](trouble.json) | [`trouble.md`](trouble.md) |

The data file is the source. The chart is generated from it. The canvas is a web
page that shows the same flow with a picture of every screen. You can move it,
zoom it, and open each screen.

## See the canvas

Each pull request that changes a flow or `src/` runs the
[User flows](../../.github/workflows/user-flows.yml) workflow. Download the
`user-flow-canvas` artifact from the run, and open `canvas/<flow>/index.html`. A
screen that the pull request changes has a **Before** view.

To build the canvases on a Windows computer that has Edge:

```powershell
npm ci
npm run flows:capture
npm run flows:build
```

Then open `.local/user-flows/canvas/<flow>/index.html`. To work on one flow, add
`-- --flow <flow>` to both commands. The installer pages have no picture in a
local build, because `installer.ps1` installs the app. Run it only on a
disposable computer.

## Where the pictures come from

| `shot` | Source |
| --- | --- |
| `app` | The real frontend. `native-app.mjs` answers for the native side. |
| `installer` | The latest released installer. |
| `site` | The product site, built from this checkout. |
| `mockup` | A sketch of a Windows or Microsoft Store screen. It has a label. |

A flow keeps its own sketches in `scripts/user-flows/sketches/<flow>.mjs`.

The `app` pictures show the real interface, but no capture or translation runs.
The film is the same in each picture.

## Change a screen or a step

1. Edit the data file. Give each node a stage, a title and a note in English and
   Chinese, and the code that owns the screen.
2. Connect the node. `main` is the main path, `option` is a choice, and `problem`
   is a failure. Use `link` to go to a node that already has a place.
3. For an `app` picture, add a recipe with the same id to
   `scripts/user-flows/screens/<flow>.mjs`. A recipe opens a page, brings it to the
   state, and returns a picture. States that several flows share are in
   [`app-states.mjs`](../../scripts/user-flows/app-states.mjs).
4. Run `npm run flows:check -- --write`.

To capture only some screens, add `-- --only home,select` to
`npm run flows:capture`.

## Add a flow

1. Add `docs/user-flows/<flow>.json`. Copy the shape of `first-run.json`.
2. Add `scripts/user-flows/screens/<flow>.mjs` with a recipe for each `app` node.
3. Run `npm run flows:check -- --write`.
4. Add a row to the table in this document.
