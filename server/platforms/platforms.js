/**
 * The three places client tickets come from. Each has its own saved sign-in.
 * `connect` lets the TaskFixer Connect browser extension hand over the person's own sign-in for that site:
 * `session` is an address that answers with the signed-in user (or nothing), `page` one that redirects to login when signed out.
 */
export const PLATFORMS = [
  { key: 'opusmaker', name: 'OpusMaker', home: 'https://opusmarker.com/', connect: { domain: 'opusmarker.com', origin: 'https://opusmarker.com', login: 'https://opusmarker.com/login', session: '/api/auth/get-session' } },
  { key: 'asana', name: 'Asana', home: 'https://app.asana.com/', connect: { domain: 'asana.com', origin: 'https://app.asana.com', login: 'https://app.asana.com/-/login', page: '/' } },
  { key: 'ddticket', name: 'DD Ticket', home: '' },
];
export const platformName = (key) => PLATFORMS.find((p) => p.key === key)?.name || '';
