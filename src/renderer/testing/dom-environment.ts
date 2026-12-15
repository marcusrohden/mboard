import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { resetHiddenAgents } from '../agent-sessions/hidden-agents';
import { resetOrchestrator } from '../orchestrator/orchestrator-store';
import { resetViewPreferences } from '../view-preferences/view-preferences';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/**
 * Registers the hooks every component test file needs: jsdom gaps that the UI and dnd-kit rely on are
 * filled in, and the rendered tree is unmounted after each test because Testing Library's automatic
 * cleanup needs vitest globals, which this project doesn't enable. Local storage and the loaded view preferences
 * are cleared after each test, so a layout one test remembers never reaches the next. Call it once at the top of a
 * test file.
 */
export function useDomEnvironment(): void {
  beforeEach(() => {
    globalThis.ResizeObserver ??= ResizeObserverStub;
    Element.prototype.scrollIntoView ??= () => undefined;
    Element.prototype.setPointerCapture ??= () => undefined;
    Element.prototype.releasePointerCapture ??= () => undefined;
    Element.prototype.hasPointerCapture ??= () => false;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetViewPreferences();
    resetHiddenAgents();
    resetOrchestrator();
    delete (window as { mboard?: unknown }).mboard;
  });
}
