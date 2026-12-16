/** The three places client tickets come from. Each has its own saved sign-in. */
export const PLATFORMS = [
  { key: 'opusmaker', name: 'OpusMaker', home: '' },
  { key: 'asana', name: 'Asana', home: 'https://app.asana.com/' },
  { key: 'ddticket', name: 'DD Ticket', home: '' },
];
export const platformName = (key) => PLATFORMS.find((p) => p.key === key)?.name || '';
