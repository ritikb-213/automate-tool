import { client, describeError } from '@/lib/server/anthropic';
import { clearKey, readKey, sameOrigin, saveKey } from '@/lib/server/session';

export const runtime = 'nodejs';
const refused = () => Response.json({ error: 'Request refused' }, { status: 403 });

export async function GET() {
  return Response.json({ connected: !!(await readKey()) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request) {
  if (!sameOrigin(request)) return refused();
  const { apiKey } = await request.json().catch(() => ({}));
  if (typeof apiKey !== 'string' || !/^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(apiKey.trim())) {
    return Response.json({ error: 'That does not look like an Anthropic API key. It starts with "sk-ant-".' }, { status: 400 });
  }
  try {
    await client(apiKey.trim()).models.list({ limit: 1 }); // checks the key without any usage cost
  } catch (err) {
    return Response.json({ error: describeError(err) }, { status: 400 });
  }
  try {
    await saveKey(apiKey.trim(), request);
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
  return Response.json({ connected: true });
}

export async function DELETE(request) {
  if (!sameOrigin(request)) return refused();
  await clearKey();
  return Response.json({ connected: false });
}
