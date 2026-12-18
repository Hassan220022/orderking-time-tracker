import React from 'react';
import { View } from 'react-native';
import {
  Host,
  RNHostView,
  TabView,
  VStack,
} from '@expo/ui/swift-ui';
import {
  background,
  frame,
  ignoreSafeArea,
  tabViewStyle,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { usePalette } from './ui';
import { workspaceTabs, type WorkspaceTabsProps } from './workspace-tabs.types';

const symbols = {
  clock: 'clock',
  shifts: 'calendar',
  history: 'list.bullet',
  profile: 'person.crop.circle',
} as const;
const systemTabs = tabViewStyle({ type: 'automatic' });
const fill = frame({ maxWidth: Infinity, maxHeight: Infinity });
const bleed = [ignoreSafeArea({ edges: 'bottom' })];

export function WorkspaceTabs({
  selected,
  onSelect,
  screens,
}: WorkspaceTabsProps) {
  const palette = usePalette();

  return (
    <Host
      style={{ flex: 1, backgroundColor: palette.bg }}
      colorScheme={palette.dark ? 'dark' : 'light'}
    >
      <TabView
        selection={selected}
        onSelectionChange={(value) => {
          const tab = workspaceTabs.find(({ key }) => key === value);
          if (tab) onSelect(tab.key);
        }}
        modifiers={[
          systemTabs,
          fill,
          // Extend only the backdrop behind the system bar and home indicator.
          background(palette.bg, { ignoresSafeAreaEdges: 'bottom' }),
          tint(palette.forest),
        ]}
      >
        {workspaceTabs.map(({ key, label }) => (
          <TabView.Tab
            key={key}
            value={key}
            label={label}
            systemImage={symbols[key]}
          >
            <VStack modifiers={bleed}>
              <RNHostView matchContents={false}>
                <View style={{ flex: 1, backgroundColor: palette.bg }}>
                  {screens[key]}
                </View>
              </RNHostView>
            </VStack>
          </TabView.Tab>
        ))}
      </TabView>
    </Host>
  );
}
