import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { api } from './api.js';

export const passkeysSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential;
const friendly = (err) => (err?.name === 'NotAllowedError' || err?.name === 'AbortError' ? new Error('The passkey prompt was closed or timed out. Try again.') : err);

/** Adds a passkey on this device to the signed-in account. */
export async function addPasskey(password) {
  const optionsJSON = await api('/account/passkey/options', { password });
  const response = await startRegistration({ optionsJSON }).catch((err) => { throw friendly(err); });
  await api('/account/passkey', { response });
}
/** Proves who you are with a passkey and sets the new password. */
export async function resetWithPasskey(email, password) {
  const optionsJSON = await api('/auth/passkey/options', {});
  const response = await startAuthentication({ optionsJSON }).catch((err) => { throw friendly(err); });
  await api('/auth/passkey/reset', { email, password, response });
}
