/* Compare presentation data only. Keep keyed list nodes and native image sources intact. */
function patchDisplay(target, values) {
  const patch = {};
  function visit(path, old, next) {
    if (old === next) return;
    if (Array.isArray(old) && Array.isArray(next) && (old.length || !next.length) && next.length >= old.length &&
        old.every((row, i) => !row?._id || row._id === next[i]?._id)) {
      next.forEach((value, i) => visit(path + '[' + i + ']', old[i], value));
      return;
    }
    if (old && next && typeof old === 'object' && typeof next === 'object' &&
        !Array.isArray(old) && !Array.isArray(next) && Object.keys(old).every(key => Object.prototype.hasOwnProperty.call(next, key)) &&
        Object.keys(next).every(key => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key))) {
      for (const key of Object.keys(next)) visit(path + '.' + key, old[key], next[key]);
      return;
    }
    patch[path] = next;
  }
  for (const key of Object.keys(values)) visit(key, target.data[key], values[key]);
  if (Object.keys(patch).length) target.setData(patch);
}
module.exports = { patchDisplay };
