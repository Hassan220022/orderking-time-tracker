/** Unknown accessibility preferences must keep the navigation surface opaque. */
export function canUseNativeGlass(
  platform: string,
  liquidGlassAvailable: boolean,
  glassEffectAPIAvailable: boolean,
  reduceTransparency?: boolean,
) {
  return (
    platform === 'ios' &&
    liquidGlassAvailable &&
    glassEffectAPIAvailable &&
    reduceTransparency === false
  );
}
