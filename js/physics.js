// ============================================================
// Shared AABB movement (used by the player controller, bots,
// grenades, and throwables). Loaded before those scripts; it
// only depends on THREE being present.
// ============================================================

function _boxOverlap(c, pos, halfW, height) {
  return pos.x - halfW < c.max.x - 1e-4 && pos.x + halfW > c.min.x + 1e-4 &&
         pos.y < c.max.y - 1e-4 && pos.y + height > c.min.y + 1e-4 &&
         pos.z - halfW < c.max.z - 1e-4 && pos.z + halfW > c.min.z + 1e-4 &&
         (!c.turn || c.touches(pos.x, pos.z, halfW));
}
// Can the entity stand with its feet at y without intersecting anything?
function _fitsAt(pos, y, halfW, height, colliders) {
  const bounds = colliders.playBounds;
  if (bounds && (Math.abs(pos.x) > bounds.x-halfW || Math.abs(pos.z) > bounds.z-halfW))
    return false;
  const test = { x: pos.x, y, z: pos.z };
  for (const c of colliders) {
    if (c.max.y <= 0.02) continue;
    if (_boxOverlap(c, test, halfW, height)) return false;
  }
  return true;
}
// stepUp > 0 lets the entity vault onto ledges up to that far above its feet
function moveEntity(pos, halfW, height, dx, dy, dz, colliders, stepUp = 0) {
  const eps = 0.001;
  let grounded = false;
  const bounds = colliders.playBounds;
  const limitX = bounds ? bounds.x-halfW : Infinity;
  const limitZ = bounds ? bounds.z-halfW : Infinity;
  pos.x = THREE.MathUtils.clamp(pos.x,-limitX,limitX);
  pos.z = THREE.MathUtils.clamp(pos.z,-limitZ,limitZ);
  const from = { x: pos.x, y: pos.y, z: pos.z };
  if (dx !== 0) {
    pos.x = THREE.MathUtils.clamp(pos.x+dx,-limitX,limitX);
    for (const c of colliders) {
      if (c.max.y <= 0.02 || c.turn) continue;
      if (_boxOverlap(c, pos, halfW, height)) {
        const rise = c.max.y - pos.y;
        if (stepUp > 0 && rise > 0 && rise <= stepUp && _fitsAt(pos, c.max.y + eps, halfW, height, colliders)) {
          pos.y = c.max.y + eps;
          continue;
        }
        pos.x = dx > 0 ? c.min.x - halfW - eps : c.max.x + halfW + eps;
      }
    }
  }
  if (dz !== 0) {
    pos.z = THREE.MathUtils.clamp(pos.z+dz,-limitZ,limitZ);
    for (const c of colliders) {
      if (c.max.y <= 0.02 || c.turn) continue;
      if (_boxOverlap(c, pos, halfW, height)) {
        const rise = c.max.y - pos.y;
        if (stepUp > 0 && rise > 0 && rise <= stepUp && _fitsAt(pos, c.max.y + eps, halfW, height, colliders)) {
          pos.y = c.max.y + eps;
          continue;
        }
        pos.z = dz > 0 ? c.min.z - halfW - eps : c.max.z + halfW + eps;
      }
    }
  }
  // Angled walls push straight out along their face, so a body slides along
  // them. If no spot fits (a tight corner), the body stays where it was.
  let pushed = false;
  if (dx !== 0 || dz !== 0) for (let pass = 0; pass < 4; pass++) {
    let clear = true;
    for (const c of colliders) {
      if (!c.turn || c.max.y <= 0.02 || !_boxOverlap(c, pos, halfW, height)) continue;
      const rise = c.max.y - pos.y;
      if (stepUp > 0 && rise > 0 && rise <= stepUp && _fitsAt(pos, c.max.y + eps, halfW, height, colliders)) {
        pos.y = c.max.y + eps;
        continue;
      }
      const { nx, nz, depth } = c.wayOut(pos.x, pos.z, halfW, from);
      pos.x += nx * (depth + eps); pos.z += nz * (depth + eps);
      clear = false; pushed = true;
    }
    if (clear) break;
  }
  if (Math.abs(pos.x)>limitX || Math.abs(pos.z)>limitZ ||
      (pushed && !_fitsAt(pos, pos.y, halfW, height, colliders))) {
    pos.x = from.x; pos.y = from.y; pos.z = from.z;
  }
  if (dy !== 0) {
    pos.y += dy;
    for (const c of colliders) {
      if (c.max.y <= 0.02) continue;
      if (_boxOverlap(c, pos, halfW, height)) {
        if (dy < 0) { pos.y = c.max.y; grounded = true; }
        else pos.y = c.min.y - height - eps;
      }
    }
  }
  if (pos.y < 0) { pos.y = 0; grounded = true; }
  return grounded;
}
