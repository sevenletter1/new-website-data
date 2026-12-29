import core from '../../lib/core.js';

export default async function onRequest(context) {
  try {
    const url = new URL(context.request.url);
    const query = (url.searchParams.get('q') || '').trim();
    const limit = Number(url.searchParams.get('limit') || 24);
    const provider = (url.searchParams.get('provider') || '').toLowerCase();
    const result = await core.search(query, limit, provider);
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: e.message || '搜索失败' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}
