import React from 'react';
import { View } from 'react-native';
import { Host, RNHostView, TabView } from '@expo/ui/swift-ui';
import { tabViewStyle } from '@expo/ui/swift-ui/modifiers';
import { usePalette } from './ui';
import { workspaceTabs, type WorkspaceTabsProps } from './workspace-tabs.types';

const symbols = {
  clock: 'clock',
  shifts: 'calendar',
  history: 'list.bullet',
  profile: 'person.crop.circle',
} as const;
const modifiers = [tabViewStyle({ type: 'automatic' })];

export function WorkspaceTabs({
  selected,
  onSelect,
  screens,
}: WorkspaceTabsProps) {
  const palette = usePalette();

  return (
    <Host style={{ flex: 1 }} colorScheme={palette.dark ? 'dark' : 'light'}>
      <TabView
        selection={selected}
        onSelectionChange={(value) => {
          const tab = workspaceTabs.find(({ key }) => key === value);
          if (tab) onSelect(tab.key);
        }}
        modifiers={modifiers}
      >
        {workspaceTabs.map(({ key, label }) => (
          <TabView.Tab
            key={key}
            value={key}
            label={label}
            systemImage={symbols[key]}
          >
            <RNHostView matchContents={false}>
              <View style={{ flex: 1, backgroundColor: palette.bg }}>
                {screens[key]}
              </View>
            </RNHostView>
          </TabView.Tab>
        ))}
      </TabView>
    </Host>
  );
}
