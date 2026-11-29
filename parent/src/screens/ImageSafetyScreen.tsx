import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  Image,
  TouchableOpacity,
  Switch,
  Modal,
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import apiClient from '../api/client';

type Props = NativeStackScreenProps<RootStackParamList, 'ImageSafety'>;

interface GalleryItem {
  id: string;
  mediaId: string;
  mediaType?: string;
  filename: string;
  thumbnailBase64: string;
  takenAt?: number;
}

export default function ImageSafetyScreen({ route, navigation }: Props) {
  const { device } = route.params;
  const [photos, setPhotos] = useState<GalleryItem[]>([]);
  const [preventDelete, setPreventDelete] = useState(true);
  const [selectedPhoto, setSelectedPhoto] = useState<GalleryItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchGallery = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setRefreshing(true);
        const res = await apiClient.get(`/device/${device.id}/gallery`);
        if (res.data?.success && res.data?.data) {
          setPhotos(Array.isArray(res.data.data.photos) ? res.data.data.photos : []);
          if (typeof res.data.data.preventGalleryDelete === 'boolean') {
            setPreventDelete(res.data.data.preventGalleryDelete);
          }
        }
      } catch {
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [device.id],
  );

  useEffect(() => {
    fetchGallery(false);
  }, [fetchGallery]);

  const handleTogglePreventDelete = async (val: boolean) => {
    setPreventDelete(val);
    try {
      await apiClient.post(`/device/${device.id}/gallery-delete-protection`, {
        preventGalleryDelete: val,
      });
    } catch {
      setPreventDelete(!val);
      Alert.alert('Failed', 'Could not update gallery protection.');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>Image Safety &amp; Gallery</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {device.deviceName} • Child photos &amp; media inspection
          </Text>
        </View>
      </View>

      <View style={styles.toggleCard}>
        <View style={{ flex: 1, paddingRight: 10 }}>
          <Text style={styles.toggleTitle}>Prevent Child from Deleting Media</Text>
          <Text style={styles.toggleSub}>
            Blocks deletion of photos/videos on child device
          </Text>
        </View>
        <Switch
          value={preventDelete}
          onValueChange={handleTogglePreventDelete}
          trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
          thumbColor="#FFFFFF"
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
        </View>
      ) : (
        <FlatList
          data={photos}
          numColumns={3}
          keyExtractor={item => item.id || item.mediaId}
          contentContainerStyle={styles.gridContent}
          columnWrapperStyle={{ gap: 8 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => fetchGallery(true)} />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No gallery photos synced yet</Text>
              <Text style={styles.emptySub}>
                Child device gallery thumbnails will appear here automatically.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.thumbWrap}
              activeOpacity={0.8}
              onPress={() => setSelectedPhoto(item)}
            >
              <Image
                source={{ uri: `data:image/jpeg;base64,${item.thumbnailBase64}` }}
                style={styles.thumbImg}
                resizeMode="cover"
              />
              {item.mediaType === 'VIDEO' && (
                <View style={styles.videoBadge}>
                  <Text style={styles.videoBadgeText}>▶</Text>
                </View>
              )}
            </TouchableOpacity>
          )}
        />
      )}

      <Modal
        visible={Boolean(selectedPhoto)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedPhoto(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            {selectedPhoto && (
              <>
                <Image
                  source={{ uri: `data:image/jpeg;base64,${selectedPhoto.thumbnailBase64}` }}
                  style={styles.fullImg}
                  resizeMode="contain"
                />
                <Text style={styles.modalName} numberOfLines={1}>
                  {selectedPhoto.filename}
                </Text>
              </>
            )}
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={() => setSelectedPhoto(null)}
            >
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F6FB' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2563EB',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  backBtn: { paddingVertical: 4, paddingRight: 8 },
  backText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  headerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  headerSub: { color: '#DBEAFE', fontSize: 12, marginTop: 1 },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    margin: 14,
    marginBottom: 4,
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  toggleTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  toggleSub: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  gridContent: { padding: 14, gap: 8, paddingBottom: 32 },
  thumbWrap: {
    flex: 1 / 3,
    aspectRatio: 1,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
  },
  thumbImg: { width: '100%', height: '100%' },
  videoBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    backgroundColor: 'rgba(15,23,42,0.75)',
    borderRadius: 999,
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoBadgeText: { color: '#FFFFFF', fontSize: 11 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  emptySub: { fontSize: 12.5, color: '#64748B', marginTop: 4, textAlign: 'center' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  modalBox: {
    width: '100%',
    backgroundColor: '#0F172A',
    borderRadius: 18,
    padding: 14,
    alignItems: 'center',
  },
  fullImg: { width: '100%', height: 340, borderRadius: 12 },
  modalName: { color: '#E2E8F0', fontSize: 13, marginTop: 10 },
  closeBtn: {
    marginTop: 12,
    backgroundColor: '#2563EB',
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 10,
  },
  closeBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
});
