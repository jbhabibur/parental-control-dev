import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { QUICK_REMOTE_TOOLS } from '../constants/parentHome.constants';
import { styles } from '../styles/parentHome.styles';

interface QuickRemoteToolsProps {
  onActionPress: (featureName: string, isPro?: boolean) => void;
}

export function QuickRemoteTools({ onActionPress }: QuickRemoteToolsProps) {
  return (
    <View style={styles.card}>
      <View style={styles.quickToolsRow}>
        {QUICK_REMOTE_TOOLS.map(tool => (
          <TouchableOpacity
            key={tool.id}
            style={styles.quickToolItem}
            onPress={() => onActionPress(tool.actionName, tool.isPro)}
          >
            <View
              style={[
                styles.quickToolIconBox,
                { backgroundColor: tool.bgColor },
              ]}
            >
              {tool.iconFamily === 'MaterialCommunityIcons' ? (
                <MaterialCommunityIcons
                  name={tool.iconName}
                  size={26}
                  color={tool.iconColor}
                />
              ) : (
                <Ionicons
                  name={tool.iconName}
                  size={26}
                  color={tool.iconColor}
                />
              )}
            </View>
            <Text style={styles.quickToolLabel}>{tool.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}
