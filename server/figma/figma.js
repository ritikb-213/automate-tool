import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.figma.com/v1';

export function parseFigmaUrl(url) {
  const u = new URL(url);
  const m = u.pathname.match(/^\/(?:design|file)\/([A-Za-z0-9]+)/);
  if (u.hostname.replace(/^www\./, '') !== 'figma.com' || !m) throw new Error('Not a Figma design link');
  const node = u.searchParams.get('node-id');
  if (!node) throw new Error('Use a link to a specific frame (right-click the frame in Figma > Copy link to selection)');
  return { key: m[1], nodeId: node.replace(/-/g, ':') };
}

const hex = (c) => `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;

function simplify(node, depth = 0, budget = { left: 400 }) {
  if (!node || node.visible === false || budget.left <= 0) return null;
  budget.left -= 1;
  const box = node.absoluteBoundingBox;
  const out = { name: node.name, type: node.type };
  if (box) out.size = `${Math.round(box.width)}x${Math.round(box.height)}`;
  const fill = node.fills?.find((f) => f.type === 'SOLID' && f.visible !== false);
  if (fill) out.color = hex(fill.color);
  if (node.characters) {
    out.text = node.characters.slice(0, 200);
    const s = node.style || {};
    out.font = `${s.fontFamily} ${s.fontWeight} ${s.fontSize}px/${Math.round(s.lineHeightPx || 0)}px ls ${s.letterSpacing || 0}`;
  }
  if (node.layoutMode && node.layoutMode !== 'NONE') {
    out.layout = `${node.layoutMode} gap ${node.itemSpacing || 0} padding ${node.paddingTop || 0} ${node.paddingRight || 0} ${node.paddingBottom || 0} ${node.paddingLeft || 0}`;
  }
  if (node.cornerRadius) out.radius = node.cornerRadius;
  if (depth < 8 && node.children) out.children = node.children.map((c) => simplify(c, depth + 1, budget)).filter(Boolean);
  return out;
}

/** Read-only by construction: this module can only send GET requests. */
export async function fetchFigmaFrame(url, token, outDir) {
  if (!token) throw new Error('FIGMA_TOKEN is not set. Add it to .env, or attach an exported PNG of the design instead.');
  const { key, nodeId } = parseFigmaUrl(url);
  const get = async (endpoint) => {
    const res = await fetch(`${API}${endpoint}`, { method: 'GET', headers: { 'X-Figma-Token': token }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`Figma returned ${res.status}${res.status === 403 ? ' (check the token and your access to this file)' : ''}`);
    return res.json();
  };
  const data = await get(`/files/${key}/nodes?ids=${encodeURIComponent(nodeId)}`);
  const node = data.nodes?.[nodeId]?.document;
  if (!node) throw new Error('Frame not found in the Figma file');
  const render = await get(`/images/${key}?ids=${encodeURIComponent(nodeId)}&format=png&scale=1`);
  let image = null;
  if (render.images?.[nodeId]) {
    const res = await fetch(render.images[nodeId], { signal: AbortSignal.timeout(60_000) });
    const body = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    if (body && body.length <= 4_500_000) {
      fs.mkdirSync(outDir, { recursive: true });
      image = path.join(outDir, 'figma-frame.png');
      fs.writeFileSync(image, body);
    }
  }
  return { spec: simplify(node), image };
}
