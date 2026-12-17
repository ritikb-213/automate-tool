import { useEffect, useState } from 'react';
import { fetchAsset, isHostedApp } from '../api.js';

function useAssetUrl(src) {
  const [state, setState] = useState({ url: isHostedApp() ? '' : src, error: '' });
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (!isHostedApp() || /^(blob:|data:)/i.test(src)) {
      setState({ url: src, error: '' });
      return () => {};
    }
    setState({ url: '', error: '' });
    fetchAsset(src).then((url) => {
      objectUrl = url;
      if (active) setState({ url, error: '' });
    }).catch((error) => {
      if (active) setState({ url: '', error: error.message });
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);
  return state;
}

export function ProtectedAsset({ src, alt, className, linkClassName, children }) {
  const { url, error } = useAssetUrl(src);
  if (error) return <span className="notice notice--danger">{error}</span>;
  if (!url) return <span className="muted">Loading screenshot…</span>;
  const image = <img className={className} src={url} alt={alt} />;
  return linkClassName
    ? <a className={linkClassName} href={url} target="_blank" rel="noreferrer">{image}{children}</a>
    : image;
}

export function ProtectedAssetLink({ src, children, className }) {
  const { url, error } = useAssetUrl(src);
  if (error) return <span className="notice notice--danger">{error}</span>;
  if (!url) return <span className="muted">Loading file…</span>;
  return <a className={className} href={url} target="_blank" rel="noreferrer">{children}</a>;
}
