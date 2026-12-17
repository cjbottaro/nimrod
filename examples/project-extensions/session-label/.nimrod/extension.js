export function handle(request, api) {
  if (request.event === 'action' && request.action === 'set-label') {
    return { metadata: request.input.trim().slice(0, 160) || null };
  }
  const prefix = api.settings.prefix.slice(0, 80);
  return { rows: request.sessions.map(session => ({
    id: session.id, indicators: [{ icon: 'status', tone: 'muted', label: prefix + session.metadata }],
  })) };
}
