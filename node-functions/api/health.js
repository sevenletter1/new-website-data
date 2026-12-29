import core from '../../lib/core.js';

export default async function onRequest(context) {
  const data = core.getHealth();
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}
