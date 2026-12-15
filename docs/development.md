# Development

mboard is built with Electron Forge 8 (Vite plugin), Electron 45, React 19 and TypeScript 6, using pnpm with the hoisted node linker. `docs/spec/v1.md` holds the behaviour; this page covers the commands.

## Layout

| Folder               | Holds                                                                                                                   | May import                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `src/domain/`        | pure model, file codec and rules                                                                                        | `yaml` only                             |
| `src/shared/`        | the `window.mboard` contract and IPC channel names                                                                      | `src/domain` types                      |
| `src/main/`          | Electron main: composition root (`index.ts`), `ports.ts`, launch config, board backend, IPC, `platform/`, `app-update/` | domain, shared, node, electron          |
| `src/preload/`       | `contextBridge` exposing `window.mboard`                                                                                | shared, `electron`                      |
| `src/renderer/`      | React UI                                                                                                                | domain, shared (never node or electron) |
| `tests/e2e/`         | Playwright Electron tests against the built app                                                                         | anything                                |
| `assets/brand/`      | the app icon (`.icns` and its SVG sources), the menu bar icon's SVG and the README wordmarks                            |                                         |
| `.github/workflows/` | `pr.yml` and `pr-title.yml` check PRs; `release.yml` releases each feature or fix merged to `main` (`scripts/release/`) |                                         |

Unit tests sit beside the code as `*.test.ts` and run in node (see `vitest.config.mts`).

## Commands

```bash
pnpm install --frozen-lockfile --store-dir "$TMPDIR/pnpm-store" --package-import-method copy
pnpm run typecheck      # tsc -b over main, preload, renderer, domain, shared and tests
pnpm test               # vitest, unit and integration
pnpm start              # dev: Forge with the Vite dev server
pnpm run package        # out/mboard-darwin-arm64/mboard.app, ad-hoc signed unless MBOARD_SIGNING_IDENTITY is set
pnpm run make           # out/make/zip/darwin/arm64/mboard-darwin-arm64-<version>.zip, the release asset
pnpm exec playwright test   # e2e against the built output (.vite/build), run package first
pnpm run test:e2e       # package, then e2e
```

Packaging and e2e need the Electron download cache somewhere writable:

```bash
export electron_config_cache="$TMPDIR/electron-cache"
```

## Running inside the Claude Code sandbox

- **Install:** `pnpm install` must run with the sandbox disabled, because the seatbelt refuses writes to `.vscode/` folders inside `node_modules`. With `--package-import-method copy` it reuses the store and takes seconds.
- **Packaging:** `pnpm run package` runs sandboxed once `electron_config_cache` points into `$TMPDIR`. A build signed with `MBOARD_SIGNING_IDENTITY` needs the sandbox disabled: the keychain is out of reach, and `codesign --verify` reports a self-signed signature as `CSSMERR_TP_NOT_TRUSTED` without the trust service.
- **e2e:** Playwright e2e (`pnpm exec playwright test`) must run with the sandbox disabled, because Electron can't start inside the seatbelt.
- **Dev server:** `pnpm start` binds a local port, which the sandbox may refuse. e2e never depends on it.
- **No `open`:** never use `open` to launch the app, and never point tests at the real Obsidian vault.

## Test hooks

Main reads these at launch (`src/main/launch-config.ts`, spec section 7): `MBOARD_USER_DATA`, `MBOARD_BOARD_PATH`, `MBOARD_FAKE_NOW`, `MBOARD_NOTIFIER_LOG`, `MBOARD_NOTIFIER_FAIL`, `MBOARD_TRASH_DIR`, `MBOARD_DISABLE_LOGIN_ITEM`, `MBOARD_DISABLE_APP_UPDATE_CHECK`, `MBOARD_CLAUDE_CONFIG_DIRS` and `MBOARD_HERDR_BIN`. The e2e fixtures (`tests/e2e/fixtures.ts`) set `MBOARD_USER_DATA`, `MBOARD_DISABLE_APP_UPDATE_CHECK`, `MBOARD_CLAUDE_CONFIG_DIRS` (a folder that doesn't exist, unless a test seeds one) and `MBOARD_HERDR_BIN` (`/usr/bin/false`) for every test, so the Agents view never reads real sessions or drives a real Herdr. They don't yet set `MBOARD_TRASH_DIR` or `MBOARD_DISABLE_LOGIN_ITEM`, which spec section 7 asks for.

Automatic app update checks only run in a packaged build, so `pnpm start` never reaches GitHub by itself. **Check for updates** in Settings still works there, and offers **Download from GitHub**, because a copy run from source can't replace itself.

## VS Code tasks

Starting mboard from VS Code runs it from source with `pnpm start`: **F5** (`.vscode/launch.json`) and **Cmd+Shift+B** (the default build task) both run **mboard: dev**. The other tasks are under **Terminal › Run Task…** (`.vscode/tasks.json`).

| Task                   | Does                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| mboard: build          | `pnpm run package`                                                                                                  |
| mboard: open           | quits a running mboard, then opens `out/mboard-darwin-arm64/mboard.app`                                             |
| mboard: build and open | quits, packages, then opens the new build                                                                           |
| mboard: dev            | quits, then `pnpm start` with `MBOARD_DISABLE_LOGIN_ITEM=1` so a dev run never registers Electron as the login item |

mboard keeps running in the menu bar after its window closes, so `open` on its own would only bring back the old process. `scripts/quit-mboard.sh` quits it first through AppleScript; the first run asks macOS to let VS Code control mboard. Stop a running **mboard: dev** before opening the packaged app, because both share one single-instance lock.

The packaged and dev apps share `~/Library/Application Support/mboard/`: `settings.json` (Open at Login, window bounds), `profiles.json` (each profile's board folder, age colours and agent settings), `agent-prompts.json` and `profiles/<id>/agent-prompts.json` (each profile's saved agent prompts and their versions) `reminders.json` and `view-preferences.json` (the board and Agents view layouts, the tasks column, the walking speed and the chat width, ADR 0050), so every build starts with the existing settings, profiles, prompts and views. Before ADR 0050 the view preferences lived in the renderer's local storage, per origin: the first run of either build after it moves its own into the shared file, and a value the file already holds wins over the other build's. Nothing here deletes that folder.

## Icons

The sources live in `assets/brand/`. They are SVGs, with the rendered images kept beside the code that ships them.

- **App icon:** `app-icon.svg`, with `app-icon-small.svg` drawn for the 16 and 32 px sizes. The packager bundles `app-icon.icns` (`packagerConfig.icon` in `forge.config.mts`). To replace it, render the ten sizes into a folder named `app-icon.iconset`, using the file names `iconutil` expects (`icon_16x16.png`, `icon_16x16@2x.png` and so on, up to `icon_512x512@2x.png`). Then run `iconutil -c icns app-icon.iconset -o assets/brand/app-icon.icns` with the sandbox disabled. macOS caches icons, so after installing a build with a new one, run `killall Dock` if the Dock still shows the old icon.
- **Menu bar icon:** `menu-bar-icon.svg`, an 18 point template. The shipped renditions are `src/main/platform/menu-bar-iconTemplate.png` (18 px) and `menu-bar-iconTemplate@2x.png` (36 px). Vite inlines them into the main bundle. They must be solid black, with the shape in the alpha channel, so that macOS can tint them for light and dark menu bars. `tray.test.ts` checks this.
- **Wordmarks:** `wordmark-light.svg` (dark text, for light backgrounds) and `wordmark-dark.svg` (light text, for dark backgrounds) head the README.

## Releasing

Every feature or fix merged into `main` is released by itself: one pull request, one merge (ADR 0008).

1. Open a pull request into `main`. Its title must be a [conventional commit](https://www.conventionalcommits.org/) such as `feat: add settings and app updates` or `fix: keep the drawer open after a rename`. `pr-title.yml` checks the title, and `pr.yml` runs typecheck, oxlint, the oxfmt check and the tests on `macos-latest`.
2. Squash-merge it. The squash commit takes the PR title, and that decides the release:
   - `fix` releases a patch version and `feat` a minor one. A breaking change (`feat!:`, or a `BREAKING CHANGE:` footer) releases a major version, or a minor one before 1.0.
   - Anything else, such as `chore`, `docs`, `ci` or `refactor`, releases nothing. It goes out with the next feature or fix.
3. `release.yml` runs `scripts/release/release.mts plan`, which counts every commit since the last `vX.Y.Z` tag and writes the release notes.
4. On `macos-latest` it installs, runs typecheck, oxlint, the oxfmt check and the tests, and sets the version in `package.json`. It loads the release signing certificate into a keychain of its own (`scripts/release/load-signing-certificate.sh`), runs `pnpm run make`, and checks the app was built as that version and signed with that certificate (ADR 0017).
5. It publishes the GitHub release, tagging the merged commit `vX.Y.Z`, with `mboard-darwin-arm64-X.Y.Z.zip` attached.
6. Last, it commits the version and the new `CHANGELOG.md` entry to `main` as `chore(release): X.Y.Z`. Pushes made with the workflow's own token don't start workflows, so this doesn't release again.
7. Copies of mboard find the new version within 6 hours, or straight away with **Check for updates** in Settings. Until the zip is attached, the release doesn't count.

Merges are released one at a time, in order. A merge made while an earlier one is still releasing waits, and goes out with any merge after it.

**When a run fails:**

- **Before publishing:** nothing was tagged. Fix the cause and re-run the workflow, or merge the fix: the next run counts every commit since the last tag.
- **While publishing:** if a release or a `vX.Y.Z` tag was left behind without its zip, delete them (`gh release delete vX.Y.Z --cleanup-tag`), then re-run the workflow.
- **Only the push to `main` failed:** the release stands. Bring `main` in line by hand: `node scripts/release/release.mts apply X.Y.Z --notes-file <the notes from the release>`, then commit `chore(release): X.Y.Z`.

### One-off repository settings

- Make the repository public, so the app can read releases without a token.
- Leave `main` without branch protection that blocks pushes, or let GitHub Actions bypass it, so the release workflow can commit the version back.
- **Settings › General › Pull Requests:** allow only **squash merging**, and set the default commit message to **Pull request title**.
- **The release signing certificate:** run `scripts/release/create-signing-certificate.sh` once, on a Mac signed in to `gh` with access to the repository. It creates "mboard release signing", keeps it in the login keychain, and sets the `MBOARD_SIGNING_CERTIFICATE` and `MBOARD_SIGNING_CERTIFICATE_PASSWORD` Actions secrets. A release fails until they're set. GitHub secrets can't be read back, so export the certificate from Keychain Access (File › Export Items…, as .p12) to keep a copy off the Mac. Replacing it gives mboard a new identity, and every Mac asks for its permissions once more (ADR 0017).

### Installing

- **First install:** download the zip from the latest release, unzip it, move `mboard.app` to `/Applications`, then run `xattr -dr com.apple.quarantine /Applications/mboard.app` once before opening it. A release is signed with the self-signed release certificate (re-signed after packaging, so `codesign --verify --deep --strict` passes) but not notarised, so macOS refuses a quarantined copy as from an unidentified developer until the quarantine flag is removed, or until you allow it under System Settings › Privacy & Security › Open Anyway.
- **Later versions:** **Install and restart** in the new version notice or in Settings downloads, checks and installs the release, then reopens mboard. mboard needs to be able to write to the folder it's in, and mustn't be running from a translocated copy (one opened straight from Downloads while quarantined). Every release has the same signing identity, so macOS keeps what was allowed, such as access to the board folder, from one version to the next. Updating from an ad-hoc version, 0.14.0 or earlier, asks once more (ADR 0017).

## Daily use from source

1. Run `pnpm run package`.
2. Copy `out/mboard-darwin-arm64/mboard.app` to `/Applications` and launch it from Finder.
3. The build is ad-hoc signed and not notarised. A local build isn't quarantined. If a copy ever is, run `xattr -dr com.apple.quarantine /Applications/mboard.app`.

An ad-hoc build is a new app to macOS every time, so it asks for access to the board folder again after each rebuild. On the Mac that holds the release certificate, sign it with that instead, outside the Claude Code sandbox, and it keeps its permissions like a release. macOS may ask once to let `codesign` use the key.

```bash
MBOARD_SIGNING_IDENTITY="mboard release signing" pnpm run package
```
