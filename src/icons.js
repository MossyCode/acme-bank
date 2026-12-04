// Small stroke icons drawn for this app.
const svg = body => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  logo: `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#b8f5d0"/><path d="M9 23 16 8l7 15M11.6 17.5h8.8" fill="none" stroke="#0b3d29" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  home: svg('<path d="M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>'),
  list: svg('<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".6" fill="currentColor"/><circle cx="4" cy="12" r=".6" fill="currentColor"/><circle cx="4" cy="18" r=".6" fill="currentColor"/>'),
  transfer: svg('<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>'),
  bill: svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
  checking: svg('<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>'),
  savings: svg('<path d="M5 12a7 6 0 0 1 13.4-2.4L21 9v4l-2 1a7 6 0 0 1-3 3v2h-3v-1.2a7 7 0 0 1-2 0V19H8v-2.4A6 6 0 0 1 5 12z"/><circle cx="15.5" cy="11" r=".7" fill="currentColor"/>'),
  credit: svg('<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19M6.5 15h3"/>'),
  house: svg('<path d="M3 11 12 4l9 7"/><path d="M5.5 9.5V20h13V9.5"/><circle cx="12" cy="13" r="1.8"/><path d="M12 14.8V18"/>'),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
};

export function accountIcon(kind) {
  return ICONS[kind] || ICONS.checking;
}
