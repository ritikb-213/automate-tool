/**
 * The three places client tickets come from. Each has its own saved sign-in.
 * `connect.session` is an address on the site that answers with the signed-in user (or nothing).
 */
export const PLATFORMS = [
  { key: 'opusmaker', name: 'OpusMaker', home: 'https://opusmarker.com/', connect: { origin: 'https://opusmarker.com', login: 'https://opusmarker.com/login', session: '/api/auth/get-session' } },
  { key: 'asana', name: 'Asana', home: 'https://app.asana.com/' },
  { key: 'ddticket', name: 'DD Ticket', home: '' },
];
export const platformName = (key) => PLATFORMS.find((p) => p.key === key)?.name || '';
