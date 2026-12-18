import React, { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { canUseNativeGlass } from './navigation-material';
import { usePalette } from './ui';

type NativeGlass = typeof import('expo-glass-effect').GlassView;

export function TabSurface({ children }: { children: ReactNode }) {
  const p = usePalette();
  const [Glass, setGlass] = useState<NativeGlass>();

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let mounted = true;
    let preferenceChanged = false;
    let subscription: { remove: () => void } | undefined;

    void import('expo-glass-effect')
      .then(async (module) => {
        if (!mounted) return;
        // Rebuilt clients expose both capability probes; older custom builds may not.
        const liquidGlass = module.isLiquidGlassAvailable();
        const effectAPI = module.isGlassEffectAPIAvailable();
        if (!canUseNativeGlass(Platform.OS, liquidGlass, effectAPI, false))
          return;
        const update = (reduceTransparency: boolean) => {
          if (!mounted) return;
          if (
            canUseNativeGlass(
              Platform.OS,
              liquidGlass,
              effectAPI,
              reduceTransparency,
            )
          )
            setGlass(() => module.GlassView);
          else setGlass(undefined);
        };
        subscription = AccessibilityInfo.addEventListener(
          'reduceTransparencyChanged',
          (reduced) => {
            preferenceChanged = true;
            update(reduced);
          },
        );
        const preference =
          await AccessibilityInfo.isReduceTransparencyEnabled();
        if (!preferenceChanged) update(preference);
      })
      .catch(() => {
        if (mounted && !preferenceChanged) setGlass(undefined);
      });

    return () => {
      mounted = false;
      subscription?.remove();
    };
  }, []);

  return (
    <View style={styles.slot}>
      <View
        testID="tab-bar"
        accessibilityRole="tablist"
        style={[
          styles.surface,
          Glass
            ? { borderColor: 'transparent' }
            : { backgroundColor: p.surface, borderColor: p.border },
        ]}
      >
        {Glass ? (
          <Glass
            testID="tab-bar-glass"
            glassEffectStyle="regular"
            colorScheme={p.dark ? 'dark' : 'light'}
            isInteractive={false}
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            style={[StyleSheet.absoluteFill, styles.glass]}
          />
        ) : null}
        {children}
      </View>
    </View>
  );
}

const radius = 28;
const styles = StyleSheet.create({
  slot: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 8,
  },
  surface: {
    width: '100%',
    maxWidth: 580,
    flexDirection: 'row',
    paddingHorizontal: 6,
    paddingVertical: 5,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius,
  },
  glass: {
    borderRadius: radius,
  },
});
