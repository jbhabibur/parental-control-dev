import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ShieldCheck } from 'lucide-react-native';
import { useTheme } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';

interface Props {
  deviceName?: string;
}

const HomeHeroCard: React.FC<Props> = ({ deviceName }) => {
  const { theme } = useTheme();
  const { t } = useLanguage();
  return (
    <View style={[styles.homeHeroCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.homeHeroTop}>
        <View style={[styles.homeHeroIcon, { backgroundColor: theme.primarySoft }]}>
          <ShieldCheck size={26} color={theme.primary} strokeWidth={2.2} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.homeHeroTitle, { color: theme.textPrimary }]}>{t('safeBrowserTitle')}</Text>
          <Text style={[styles.homeHeroSubtitle, { color: theme.textSecondary }]}> 
            {deviceName ? `Protected browsing for ${deviceName}` : 'Kid-safe browsing protected by Parent'}
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  homeHeroCard: {
    padding: 16,
    borderWidth: 1,
    borderRadius: 12,
    marginBottom: 12,
  },
  homeHeroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  homeHeroIcon: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeHeroTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  homeHeroSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
});

export default HomeHeroCard;
