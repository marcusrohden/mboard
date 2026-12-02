const CHEVRON_PATHS = {
  left: 'M10 3.5 L5.5 8 L10 12.5',
  right: 'M6 3.5 L10.5 8 L6 12.5',
} as const;

/** A 16 px chevron pointing `direction`, drawn in the current text colour. Hidden from assistive technology. */
export function ChevronIcon({ direction }: { direction: keyof typeof CHEVRON_PATHS }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d={CHEVRON_PATHS[direction]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
