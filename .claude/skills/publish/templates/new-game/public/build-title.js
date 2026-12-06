// The title says what the build is: "<name> UNCHECKED" unless build-check.json (written by claude-setup's
// `build-check.mjs stamp`) names this build's id (build-id.txt, written by `npm run build`). A classic script,
// so the compare can be read by a test; it never blocks the game, an unstamped build still runs.
(function (root) {
  function buildTitle(name, id, stamp) {
    return stamp && id && stamp.build === id ? name : name + ' UNCHECKED'
  }
  root.buildTitle = buildTitle
  if (typeof document === 'undefined') return
  var name = document.title.replace(/ UNCHECKED$/, '')
  function get(file, text) {
    return fetch(file, { cache: 'no-store' }).then(function (r) { return r.ok ? (text ? r.text() : r.json()) : null }).catch(function () { return null })
  }
  Promise.all([get('build-id.txt', true), get('build-check.json', false)]).then(function (v) {
    document.title = buildTitle(name, v[0] ? v[0].trim() : '', v[1])
  })
})(typeof window !== 'undefined' ? window : this)
