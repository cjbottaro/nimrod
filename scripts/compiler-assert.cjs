// The Solid transform's Babel helpers use only assert(condition, message)
// and assert.fail(). Keep validation without bundling a Node polyfill tree.
function fail(message) { throw new Error(message || 'Invalid compiler state'); }
function assert(condition, message) { if (!condition) fail(message); }
assert.fail = fail;
module.exports = assert;
