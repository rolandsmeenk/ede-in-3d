import { attribute, cos, float, fwidth, positionWorld, smoothstep, step } from 'three/tsl';

// Shared low-cost roof shader. Attribute: pattern type, scaled XZ phase axis, strength.
// Pattern 1 is tile courses; pattern 2 is corrugation ribs.
export function roofSurfaceColor(baseColor) {
  const style = attribute('roofSurfaceStyle', 'vec4');
  const tile = step(0.5, style.x).mul(float(1).sub(step(1.5, style.x)));
  const corrugated = step(1.5, style.x);
  const phase = positionWorld.x.mul(style.y).add(positionWorld.z.mul(style.z)).mul(6.28318530718);
  const amplitude = tile.mul(0.018).add(corrugated.mul(0.045)).mul(style.w);
  // Fade only the repeated relief when a course is approaching pixel scale.
  // This prevents distant roof lines from flickering while retaining the base finish.
  const cyclesPerPixel = fwidth(phase).div(6.28318530718);
  const detail = float(1).sub(smoothstep(0.34, 0.54, cyclesPerPixel));
  return baseColor.mul(cos(phase).mul(amplitude).mul(detail).add(1));
}

export function roofSurfaceStyle({ type, spacing = 0.33, axisXZ = [1, 0], strength = 1 } = {}) {
  const code = type === 'corrugated_sheet' ? 2 : type === 'tile' || type === 'clay_tile' || type === 'concrete_tile' ? 1 : 0;
  const length = Math.hypot(axisXZ[0], axisXZ[1]);
  if (!code || !(spacing > 0) || length < 1e-5) return [0, 0, 0, 0];
  const scale = 1 / (spacing * length);
  return [code, axisXZ[0] * scale, axisXZ[1] * scale, Math.max(0, Math.min(1, strength))];
}
