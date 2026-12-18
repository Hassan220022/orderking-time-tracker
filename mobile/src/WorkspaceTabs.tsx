import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon, styles, usePalette, type IconName } from './ui';
import {
  workspaceTabs,
  type Tab,
  type WorkspaceTabsProps,
} from './workspace-tabs.types';

const icons: Record<Tab, { normal: IconName; selected: IconName }> = {
  clock: { normal: 'time-outline', selected: 'time' },
  shifts: { normal: 'calendar-outline', selected: 'calendar' },
  history: { normal: 'list-outline', selected: 'list' },
  profile: { normal: 'person-outline', selected: 'person' },
};

/** Standard opaque navigation for platforms without this SwiftUI system view. */
export function WorkspaceTabs({
  selected,
  onSelect,
  screens,
}: WorkspaceTabsProps) {
  const palette = usePalette();

  return (
    <>
      {workspaceTabs.map(({ key }) => (
        <View
          key={key}
          style={{ flex: 1, display: key === selected ? 'flex' : 'none' }}
          accessibilityElementsHidden={key !== selected}
          importantForAccessibility={
            key === selected ? 'auto' : 'no-hide-descendants'
          }
          aria-hidden={key !== selected}
        >
          {screens[key]}
        </View>
      ))}
      <View
        testID="tab-bar"
        accessibilityRole="tablist"
        style={{
          backgroundColor: palette.surface,
          borderTopWidth: 1,
          borderColor: palette.border,
          alignItems: 'center',
          paddingHorizontal: 7,
        }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: 580,
            flexDirection: 'row',
            paddingVertical: 6,
          }}
        >
          {workspaceTabs.map(({ key, label }) => {
            const active = key === selected;
            return (
              <Pressable
                key={key}
                testID={`tab-${key}`}
                accessibilityLabel={label}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                aria-selected={active}
                onPress={() => onSelect(key)}
                style={({ pressed }) => ({
                  minHeight: 54,
                  flex: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <View
                  style={[
                    styles.iconCircle,
                    {
                      width: 39,
                      height: 26,
                      borderRadius: 15,
                      backgroundColor: active ? palette.soft : 'transparent',
                    },
                  ]}
                >
                  <Icon
                    name={active ? icons[key].selected : icons[key].normal}
                    color={active ? palette.forest : palette.text}
                    size={18}
                  />
                </View>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: active ? '800' : '600',
                    color: active ? palette.forest : palette.text,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </>
  );
}
