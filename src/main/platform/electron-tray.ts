import { Menu, nativeImage, Tray, type NativeImage } from 'electron';
import type { TrayMenuItem, TrayPort } from './adapters';
import standardIcon from './menu-bar-iconTemplate.png?inline';
import retinaIcon from './menu-bar-iconTemplate@2x.png?inline';

/**
 * Builds the template tray image from the 18 point menu-bar icon (`assets/brand/menu-bar-icon.svg`): its 1x
 * and 2x renditions, inlined into the main bundle, tinted by macOS for light and dark menu bars.
 *
 * @throws Error when a rendition can't be decoded, because an empty image would leave mboard with no way
 *   back once its window is closed.
 */
export function createTrayImage(): NativeImage {
  const image = nativeImage.createFromDataURL(standardIcon);
  image.addRepresentation({ scaleFactor: 2, dataURL: retinaIcon });
  if (image.isEmpty()) throw new Error('mboard could not load its menu bar icon.');
  image.setTemplateImage(true);
  return image;
}

/** The menu-bar item, backed by Electron's `Tray`. Holds the only reference so it isn't garbage collected. */
export function createElectronTray(): TrayPort {
  const tray = new Tray(createTrayImage());
  tray.setToolTip('mboard');
  let title = '';
  return {
    setTitle(next) {
      if (next === title) return;
      title = next;
      tray.setTitle(next);
    },
    setMenu(items: readonly TrayMenuItem[]) {
      tray.setContextMenu(Menu.buildFromTemplate([...items]));
    },
    destroy() {
      tray.destroy();
    },
  };
}
