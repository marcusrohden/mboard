# 20. The single column view, and where the board layout is kept

- Status: accepted (asked for by the user; where it is kept decided by Claude, 2026-12-02)
- Qualifies: ADR 0001, for what the user-data folder holds; ADR 0019, for what every profile shares

## Context

The user keeps mboard in a small window in a corner of the screen. At the 720 px minimum the five columns don't fit, so the board scrolls sideways and only part of it shows. They want to see one column at a time, switched on and off from a button beside the Settings gear, whose icon shows the view it switches to.

That layout has to survive a relaunch, or it has to be turned on again every time mboard starts. It also has to survive a switch of profile: the board screen starts afresh on a switch (ADR 0019), so state held there is lost. It suits the window, not the board, so every profile should share it, as they share the window bounds.

The settings every profile shares are kept in `settings.json`, written by main. The only one the renderer changes, open at login, goes through the menu-bar platform, because it also sets the login item. Two places were weighed:

- **`settings.json`, through main:** one place for shared settings. It needs a new contract method and event, argument checks, a service in main to own it and the fake bridge's copy. The renderer would also learn the layout only after an IPC round trip, so the board would open in all columns and then jump, or wait. Toggling could fail, with an error toast, when `settings.json` can't be read, which then refuses every write.
- **The renderer's local storage:** read synchronously, so the board opens in the right layout at once, and a toggle can't fail. It lives in the user-data folder (`Local Storage/`), under the `app://bundle` origin, which every version of mboard shares, so it survives app updates. It holds nothing main needs.

## Decision

- **The view:** the header has a button just before Settings (⌘\\). In the all columns view it reads **Show one column** and is drawn as one column; in the single column view it reads **Show all columns** and is drawn as three. Its name and icon say what it switches to, so it has no pressed state. It is off in the archived view, which has no columns.
- **One column at a time:** the column shown takes the board's width, up to 760 px, under a tab bar with every column's name and count, between **Previous column** (⇧⌘[) and **Next column** (⇧⌘]). ⇧⌘[ and ⇧⌘] are the macOS keys for the previous and next tab. The tabs themselves have no shortcut; the arrow keys, Home and End move between them, as in Settings.
- **Nothing switches column by itself.** A new task, or one moved to another column, leaves the column shown as it is, and the tabs' counts show where it went. Following the task would pull the person away from the column they chose.
- **Dragging** works within the column shown. Moving to another column goes through ⌘1 to ⌘5, a card's **Complete** or the drawer's column select.
- **Archive all done** (⌥⌘A) is handled by the board, not by the Done column's **Archive all** button, so it works whichever column is shown. It still asks first, and is off while Done is empty.
- **Where it is kept:** local storage, under `mboard.boardLayout`, as `{ layout: 'allColumns' | 'singleColumn', shownColumn: <column> }`. Each part that is missing or unknown falls back to its own default, all columns and In progress. Storage that can't be read or written is logged and otherwise ignored: the board opens in all columns, and a toggle still works until the window closes.
- **Shared by every profile,** like the window bounds.

## Consequences

- Shared settings now live in two places: `settings.json` for what main needs, and local storage for this view. A setting the renderer alone uses, and that can be lost without harm, may follow this one. Anything main reads, or that matters to keep, still goes in `settings.json`.
- `pnpm start` serves the renderer from the Vite dev server, a different origin, so a dev run keeps its own layout, apart from the packaged app's.
- Clearing the user-data folder, or only its `Local Storage/`, resets the view to all columns.
- Component tests clear local storage after each test, so one test's layout never reaches the next. An e2e test relaunches the built app on the same user-data folder to check the layout comes back.
- The window's 720 px minimum stays. The single column view makes a window that size readable, but doesn't allow a smaller one.
