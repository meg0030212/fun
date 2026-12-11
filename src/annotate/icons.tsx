import React from 'react';

type P = { size?: number };
const mk = (path: React.ReactNode) => ({ size = 18 }: P) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6}
    strokeLinecap="round" strokeLinejoin="round" className="icon" aria-hidden>
    {path}
  </svg>
);

export const AIcon = {
  check: mk(<path d="M4.5 10.5l3.5 3.5 7.5-8" />),
  pencil: mk(<><path d="M13.5 3.5l3 3L7 16H4v-3z" /><path d="M11.5 5.5l3 3" /></>),
  select: mk(<path d="M5 3.2l10.2 6.3-4.6 1.3-2 4.4z" />),
  arrow: mk(<><path d="M4 16L15.5 4.5" /><path d="M9.5 4h6.5v6.5" /></>),
  rect: mk(<rect x="3" y="5" width="14" height="10" rx="1" />),
  ellipse: mk(<ellipse cx="10" cy="10" rx="7.2" ry="5.6" />),
  text: mk(<><path d="M4.5 5.5V4h11v1.5" /><path d="M10 4v12.5" /><path d="M7.5 16.5h5" /></>),
  note: mk(<><path d="M4 3.5h12v8.3l-4.7 4.7H4z" /><path d="M11.3 16.5V11.8H16" /></>),
  highlight: mk(<><path d="M12.6 3.4l4 4-6.8 6.8-4-4z" /><path d="M5.8 10.2l-1.6 4 1.6 1.6 4-1.6" /><path d="M3 17.5h5" /></>),
  eraser: mk(<><path d="M3.8 12.6l7.6-7.6a1.6 1.6 0 0 1 2.2 0l2.4 2.4a1.6 1.6 0 0 1 0 2.2L10.4 16H7.2z" /><path d="M7.6 8.8l4.6 4.6" /><path d="M10.4 16H17" /></>),
  undo: mk(<><path d="M7.5 5L4 8.5 7.5 12" /><path d="M4.5 8.5H12a4 4 0 0 1 0 8H9" /></>),
  redo: mk(<><path d="M12.5 5L16 8.5 12.5 12" /><path d="M15.5 8.5H8a4 4 0 0 0 0 8h3" /></>),
  minus: mk(<path d="M5 10h10" />),
  plus: mk(<path d="M10 5v10M5 10h10" />),
  fit: mk(<><path d="M3 7.5V3h4.5" /><path d="M12.5 3H17v4.5" /><path d="M17 12.5V17h-4.5" /><path d="M7.5 17H3v-4.5" /></>),
  full: mk(<><path d="M11.5 3H17v5.5" /><path d="M8.5 17H3v-5.5" /><path d="M17 3l-5.5 5.5" /><path d="M3 17l5.5-5.5" /></>),
  exitFull: mk(<><path d="M16.5 3.5l-5 5" /><path d="M11.5 4.5v4h4" /><path d="M3.5 16.5l5-5" /><path d="M8.5 15.5v-4h-4" /></>),
  download: mk(<><path d="M10 3v9.5" /><path d="M6 8.5l4 4 4-4" /><path d="M4 14.5v2h12v-2" /></>),
  replace: mk(<><rect x="3" y="4" width="14" height="12" rx="1.5" /><path d="M3 13l3.5-3.5 2.5 2.5 2-2 5 5" /><circle cx="13" cy="7.8" r="1.2" /></>),
  front: mk(<><rect x="3" y="3" width="9" height="9" rx="1" strokeDasharray="2 2" /><rect x="8" y="8" width="9" height="9" rx="1" fill="currentColor" fillOpacity={0.25} /></>),
  back: mk(<><rect x="8" y="8" width="9" height="9" rx="1" strokeDasharray="2 2" /><rect x="3" y="3" width="9" height="9" rx="1" fill="currentColor" fillOpacity={0.25} /></>),
  copy: mk(<><rect x="7" y="7" width="10" height="10" rx="1.5" /><path d="M13 7V4.5A1.5 1.5 0 0 0 11.5 3h-7A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13H7" /></>),
  trash: mk(<><path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11" /></>),
};
