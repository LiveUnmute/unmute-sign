// Icon set copied from the main Unmute app (app/js/screens.js), so the hackathon pages draw the same glyphs.
// Static SVG strings only; set with innerHTML from trusted constants, never from user input.
export const ICONS = {
  home: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.6 10.2 12 3.7l8.4 6.5V20a.9.9 0 0 1-.9.9H4.5a.9.9 0 0 1-.9-.9v-9.8Z"/><path d="M9.6 20.9v-6.3h4.8v6.3"/></svg>`,

  hand: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8.5 13.4V6.2a1.4 1.4 0 0 1 2.8 0v5.6"/>
    <path d="M11.3 11.8V4.7a1.4 1.4 0 0 1 2.8 0v7.1"/>
    <path d="M14.1 11.8V6.6a1.4 1.4 0 0 1 2.8 0v7.2"/>
    <path d="M8.5 13.4v-1.1a1.4 1.4 0 0 0-2.8 0v3.9a5.9 5.9 0 0 0 5.9 5.9h1.1a5.9 5.9 0 0 0 5.9-5.9v-2.1"/>
  </svg>`,

  speech: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20.4 11.6a7.7 7.7 0 0 1-8.3 7.6 8.9 8.9 0 0 1-2.4-.4L4.6 20.4l1.3-3.9a7.6 7.6 0 0 1-1.3-4.4 7.7 7.7 0 0 1 7.9-7.6h.4a7.7 7.7 0 0 1 7.5 7.1Z"/>
    <path d="M9.2 11.6h.01"/><path d="M12.4 11.6h.01"/><path d="M15.6 11.6h.01"/>
  </svg>`,

  clock: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 7.2V12l3.2 2"/></svg>`,

  gear: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.1 14.4a1.5 1.5 0 0 0 .3 1.7l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.5 1.5 0 0 0-2.6 1.1v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.5 1.5 0 0 0-2.6-1.1l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.5 1.5 0 0 0-1.1-2.6h-.2a1.9 1.9 0 1 1 0-3.8h.1a1.5 1.5 0 0 0 1.1-2.6l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.5 1.5 0 0 0 1.7.3h.1a1.5 1.5 0 0 0 .9-1.4v-.2a1.9 1.9 0 1 1 3.8 0v.1a1.5 1.5 0 0 0 2.6 1.1l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.5 1.5 0 0 0 1.1 2.6h.2a1.9 1.9 0 1 1 0 3.8h-.1a1.5 1.5 0 0 0-1.4.9Z"/></svg>`,

  repeat: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.5a8 8 0 1 1-2.6-5.9"/><path d="M20.2 4.4v4.2h-4.2"/></svg>`,

  mic: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.6" width="6" height="10.6" rx="3"/><path d="M5.6 11a6.4 6.4 0 0 0 12.8 0"/><path d="M12 17.4v3.2"/></svg>`,

  play: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" style="margin-left:2px"><path d="M8 4.8c0-.9 1-1.5 1.8-1l9 6.4a1.7 1.7 0 0 1 0 2.8l-9 6.4c-.8.5-1.8-.1-1.8-1V4.8Z"/></svg>`,

  camera: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3.2 8.4h2.9l1.5-2.1h6.8l1.5 2.1h2.9a1.4 1.4 0 0 1 1.4 1.4v7.4a1.4 1.4 0 0 1-1.4 1.4H3.2a1.4 1.4 0 0 1-1.4-1.4V9.8a1.4 1.4 0 0 1 1.4-1.4Z"/>
    <circle cx="12" cy="13.4" r="3.2"/>
  </svg>`,

  lock: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <rect x="4.4" y="10.4" width="15.2" height="10.2" rx="1.2"/>
    <path d="M8 10.4V7.6a4 4 0 0 1 8 0v2.8"/>
  </svg>`,
};

