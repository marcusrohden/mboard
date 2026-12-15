import { useEffect, useState, type ReactNode } from 'react';
import { getMboardApi } from '../mboard-api';
import screenStyles from '../screens/Screens.module.css';
import { loadViewPreferences } from './view-preferences';

/**
 * Shows `children` once the view preferences main keeps are loaded (ADR 0050), so every view opens as the person
 * last left it rather than changing a moment later. Loading never fails: views fall back to their defaults.
 */
export function ViewPreferencesGate({ children }: { children: ReactNode }) {
  const [isLoaded, setIsLoaded] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    void loadViewPreferences(getMboardApi()).finally(() => {
      if (isCurrent) setIsLoaded(true);
    });
    return () => {
      isCurrent = false;
    };
  }, []);
  if (!isLoaded) {
    return (
      <p role="status" className={screenStyles.status}>
        Loading…
      </p>
    );
  }
  return children;
}
