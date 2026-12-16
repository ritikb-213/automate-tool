'use client';
import { LogIn, LogOut } from 'lucide-react';

export default function ClaudeStatus({ connected, onConnect, onDisconnected }) {
  if (!connected) {
    return <button type="button" className="button button--primary" onClick={onConnect}><LogIn size={16} /> Connect Claude</button>;
  }
  const disconnect = async () => {
    await fetch('/api/session', { method: 'DELETE', headers: { 'x-taskfixer': '1' } });
    onDisconnected();
  };
  return (
    <span className="claude-status">
      <span className="claude-status__dot" /> <span className="claude-status__label">Claude connected</span>
      <button type="button" className="button" onClick={disconnect} aria-label="Disconnect" title="Disconnect"><LogOut size={15} /> <span className="button__label">Disconnect</span></button>
    </span>
  );
}
