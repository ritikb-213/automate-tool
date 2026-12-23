import { useCallback, useState } from 'react';
import { bookmarklet } from '../ticketButton.js';
import { Notice } from './ui.jsx';

/** For someone already signed in to OpusMaker in their own browser: no sign-in here, nothing to install. */
export default function TicketButton() {
  const [clicked, setClicked] = useState(false);
  // React refuses a javascript: address written in the markup, so it is set on the element itself.
  const link = useCallback((el) => el?.setAttribute('href', bookmarklet(window.location.origin)), []);
  return (
    <Notice>
      <strong>Already signed in to OpusMaker? Get tickets without signing in here.</strong><br />
      1. Show your bookmarks bar (Ctrl+Shift+B) and drag this button onto it: <a ref={link} className="button button--primary" onClick={(e) => { e.preventDefault(); setClicked(true); }}>Send to TaskFixer</a><br />
      2. Open Tasks in OpusMaker and click that bookmark.
      {clicked && <><br /><em>Drag it to the bookmarks bar; clicking it here does nothing.</em></>}
    </Notice>
  );
}
