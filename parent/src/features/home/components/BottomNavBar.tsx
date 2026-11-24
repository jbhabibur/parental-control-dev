import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { BOTTOM_TABS } from '../constants/parentHome.constants';
import { BottomTabName } from '../types/parentHome.types';
import { styles } from '../styles/parentHome.styles';

interface BottomNavBarProps {
  activeTab: BottomTabName;
  onSelectTab: (tab: BottomTabName) => void;
}

export function BottomNavBar({ activeTab, onSelectTab }: BottomNavBarProps) {
  return (
    <SafeAreaView edges={['bottom']} style={styles.bottomTabContainer}>
      {BOTTOM_TABS.map(tab => {
        const isActive = activeTab === tab.name;
        return (
          <TouchableOpacity
            key={tab.name}
            style={styles.tabItem}
            onPress={() => onSelectTab(tab.name)}
          >
            <View
              style={[styles.tabIconPill, isActive && styles.tabIconPillActive]}
            >
              <Ionicons
                name={isActive ? tab.icon : tab.outline}
                size={21}
                color={isActive ? '#2E5BFF' : '#64748B'}
              />
            </View>
            <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>
              {tab.name}
            </Text>
          </TouchableOpacity>
        );
      })}
    </SafeAreaView>
  );
}
