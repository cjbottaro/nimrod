# Named processes

Declare each process with an executable name and a declared pathSetting. Call `await api.exec(name, args)` only inside a live handler. Inspect its exit code. Argument arrays are passed as arguments, not shell text. Do not retain the call API or bypass the named executable mechanism.
