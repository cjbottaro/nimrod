export function activate() {
  return {
    actions: {
      'set-label'({ input }) { return { metadata: input.trim().slice(0, 160) || null }; },
      refresh() { return { refresh: true }; },
    },
    refresh(sessions, api) {
      const prefix = api.settings.prefix.slice(0, 80);
      return sessions.map(({ id, metadata }) => ({
        id, indicators: [{ icon: 'status', tone: 'muted', label: prefix + metadata }],
      }));
    },
  };
}
