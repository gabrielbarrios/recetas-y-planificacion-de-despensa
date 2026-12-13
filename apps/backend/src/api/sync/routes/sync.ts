export default {
  routes: [
    { method: 'GET', path: '/sync/changes', handler: 'sync.changes' },
    { method: 'GET', path: '/sync/status', handler: 'sync.status' },
  ],
};
