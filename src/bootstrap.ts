// Don't initialize harnesses, editors, settings or extension modules in the
// physical shell. Only project and auxiliary documents need the full graph.
if (new URLSearchParams(location.search).has('projects')) {
  void import('./project-shell').then(module => module.mountProjectShell()).catch(error => {
    document.body.textContent = 'Could not open projects: ' + String(error);
  });
} else {
  void import('./main').catch(error => {
    const frame = window.frameElement as import('./project-frame').ProjectFrame | null;
    if (frame?.projectPort) frame.projectPort.fail(error);
    else document.body.textContent = 'Could not open Nimrod: ' + String(error);
  });
}
