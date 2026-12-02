/** A 16 px single column holding three tasks, for the button that shows one column. Hidden from assistive technology. */
export function SingleColumnIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="3.75" y="1.75" width="8.5" height="12.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6 5.5 H10 M6 8 H10 M6 10.5 H10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** A 16 px row of three columns, for the button that shows all columns. Hidden from assistive technology. */
export function AllColumnsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1.25" y="2.25" width="3.5" height="11.5" rx="1" />
        <rect x="6.25" y="2.25" width="3.5" height="11.5" rx="1" />
        <rect x="11.25" y="2.25" width="3.5" height="11.5" rx="1" />
      </g>
    </svg>
  );
}
