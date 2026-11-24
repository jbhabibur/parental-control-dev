import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { FeatureItem } from '../types/parentHome.types';
import { styles } from '../styles/parentHome.styles';

interface FeatureSectionProps {
  title: string;
  items: FeatureItem[];
  rightActionText?: string;
  onRightActionPress?: () => void;
  onActionPress: (featureName: string, isPro?: boolean) => void;
}

export function FeatureSection({
  title,
  items,
  rightActionText,
  onRightActionPress,
  onActionPress,
}: FeatureSectionProps) {
  const renderFeatureIcon = (item: FeatureItem) => {
    const color = '#1E293B';
    const size = 22;

    if (item.iconFamily === 'MaterialCommunityIcons') {
      return (
        <MaterialCommunityIcons
          name={item.iconName}
          size={size}
          color={color}
        />
      );
    }
    return <Ionicons name={item.iconName} size={size} color={color} />;
  };

  return (
    <View style={styles.sectionContainer}>
      {/* Section Header */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitleRow}>
          <View style={styles.blueIndicator} />
          <Text style={styles.sectionTitle}>{title}</Text>
        </View>
        {rightActionText && (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() =>
              onRightActionPress
                ? onRightActionPress()
                : onActionPress('App Limits')
            }
          >
            <Text style={styles.sectionRightAction}>
              {rightActionText} &gt;
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Feature Rows Card */}
      <View style={styles.card}>
        {items.map((item, index) => (
          <TouchableOpacity
            key={item.id}
            style={[
              styles.featureRow,
              index === items.length - 1 && styles.featureRowLast,
            ]}
            activeOpacity={0.6}
            onPress={() => onActionPress(item.title, item.isPro)}
          >
            <View style={styles.featureLeft}>
              <View style={styles.featureIconWrapper}>
                {renderFeatureIcon(item)}
                {item.hasWarning && (
                  <View style={styles.warningDot}>
                    <Text style={styles.warningDotText}>!</Text>
                  </View>
                )}
              </View>
              <Text style={styles.featureTitle}>{item.title}</Text>
            </View>

            <View style={styles.featureRight}>
              {item.isPro && (
                <View style={styles.proBadge}>
                  <Text style={styles.proBadgeText}>✦ PRO</Text>
                </View>
              )}
              {item.badgeCount !== undefined && item.badgeCount > 0 && (
                <View style={styles.redCountBadge}>
                  <Text style={styles.redCountText}>{item.badgeCount}</Text>
                </View>
              )}
              {!item.isPro && (
                <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
              )}
            </View>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

export default FeatureSection;
