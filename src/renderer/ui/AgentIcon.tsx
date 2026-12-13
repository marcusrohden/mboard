/** A 16 px terminal prompt drawn in the current text colour, for starting an agent. Hidden from assistive technology. */
export function AgentIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M4.5 6.5 L6.5 8.25 L4.5 10 M8 10.25 H11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
