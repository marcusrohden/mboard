import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import type { MenuShortcut } from '../../shared/contract';

/** What the app menu's own items do. */
export interface AppMenuActions {
  openSettings(): void;
  changeBoardFolder(): void;
  /** Passes a shortcut macOS keeps for itself to the page, which runs it as its own. */
  pressShortcut(shortcut: MenuShortcut): void;
}

/**
 * Installs the macOS app menu: the app menu with **Settings…** (Cmd+, in its usual place after About),
 * **Change board folder…** and Quit, and the standard Edit and Window menus so undo, cut, copy, paste and
 * select all work in text fields and Cmd+W closes (hides) the window. Settings is a menu accelerator, so
 * Cmd+, works on every screen and over every dialog; the renderer's own Command shortcuts leave it, and
 * every other menu key, alone. Quit uses the `quit` role, which goes through `app.quit()`. An **Agents** menu holds
 * **Next Agent** (Cmd+`), which macOS would otherwise keep to switch windows before the page sees it; the page runs it
 * only in the Agents view (ADR 0048).
 */
export function installAppMenu(actions: AppMenuActions): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => actions.openSettings() },
        { type: 'separator' },
        { label: 'Change board folder…', click: () => actions.changeBoardFolder() },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Agents',
      submenu: [{ label: 'Next Agent', accelerator: 'CmdOrCtrl+`', click: () => actions.pressShortcut('nextAgent') }],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
