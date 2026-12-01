// 20x20 stroke icons in the style of VS Code codicons.
const wrap = (body: string) =>
  `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons: Record<string, string> = {
  select: wrap('<path d="M5 3l10 6.5-4.6 1.2L8.3 15z"/><path d="M10.4 10.7l3.3 4.3"/>'),
  hand: wrap('<path d="M7 10V4.8a1.2 1.2 0 012.4 0V9m0-.5V3.6a1.2 1.2 0 012.4 0V9m0-.6V4.6a1.2 1.2 0 012.4 0v6.6c0 3.3-2.2 5.8-5.3 5.8-2 0-3.2-.9-4.3-2.4L2.6 11a1.2 1.2 0 011.9-1.4L7 12"/>'),
  highlight: wrap('<path d="M12.5 3.5l4 4-6.8 6.8-4-4z"/><path d="M5.7 10.3L4 15.5h4.2l1.5-1.2"/><path d="M3 17.5h14" stroke-width="2.4" stroke-opacity=".55"/>'),
  underline: wrap('<path d="M6 3.5v6a4 4 0 008 0v-6"/><path d="M4.5 16.5h11"/>'),
  strikeout: wrap('<path d="M13.8 6.2C13.3 4.6 11.8 3.6 10 3.6c-2.3 0-3.8 1.3-3.8 3 0 1.2.8 2 2.2 2.6"/><path d="M3.5 10.5h13"/><path d="M6.4 13.9c.6 1.6 2 2.5 3.8 2.5 2.4 0 3.9-1.3 3.9-3"/>'),
  squiggly: wrap('<path d="M6 3.5v5.5a4 4 0 008 0V3.5"/><path d="M3.5 16.5l1.7-1.4 1.7 1.4 1.7-1.4 1.7 1.4 1.7-1.4 1.7 1.4 1.7-1.4 1.7 1.4"/>'),
  note: wrap('<path d="M4.5 3.5h11a1.5 1.5 0 011.5 1.5v7.5a1.5 1.5 0 01-1.5 1.5H9l-3.5 3v-3H4.5A1.5 1.5 0 013 12.5V5a1.5 1.5 0 011.5-1.5z"/><path d="M6.5 7.5h7M6.5 10.5h4.5"/>'),
  freetext: wrap('<path d="M4 5V3.5h12V5"/><path d="M10 3.5v13"/><path d="M7.5 16.5h5"/>'),
  ink: wrap('<path d="M13.6 3.4a1.9 1.9 0 012.7 2.7L7.6 14.8 4 16l1.2-3.6z"/><path d="M12.2 4.8l3 3"/>'),
  square: wrap('<rect x="3.5" y="4.5" width="13" height="11" rx="1"/>'),
  circle: wrap('<ellipse cx="10" cy="10" rx="6.8" ry="5.8"/>'),
  line: wrap('<path d="M4 16L16 4"/>'),
  arrow: wrap('<path d="M4 16L16 4"/><path d="M9.5 4H16v6.5"/>'),
  image: wrap('<rect x="3" y="4" width="14" height="12" rx="1.5"/><circle cx="7.5" cy="8.2" r="1.4"/><path d="M3.5 14.5l4-4 3 3 2-2 4 3.5"/>'),
  signature: wrap('<path d="M2.5 13.5c2-5 3.6-8.6 4.8-8.6 1.6 0-1.3 9.8.5 9.8 1.2 0 2-3.6 3.1-3.6.9 0 .6 2.4 1.7 2.4.9 0 1.6-1 2.7-1.6"/><path d="M2.5 17h15" stroke-opacity=".6"/>'),
  rotateLeft: wrap('<path d="M4.5 8.5a6 6 0 1 1 1.3 5.6"/><path d="M4 4.5v4h4"/>'),
  rotateRight: wrap('<path d="M15.5 8.5a6 6 0 1 0-1.3 5.6"/><path d="M16 4.5v4h-4"/>'),
  seal: wrap('<path d="M10 2.8l6 2.4v4.6c0 3.7-2.6 6.4-6 7.4-3.4-1-6-3.7-6-7.4V5.2z"/><path d="M7.2 10l2 2 3.8-4"/>'),
};
