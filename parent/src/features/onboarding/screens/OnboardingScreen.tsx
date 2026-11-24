import React, { useState, useRef } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StatusBar,
    Alert,
    FlatList,
    Dimensions,
    type ListRenderItemInfo,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../../navigation/types';
import { saveAuthSession } from '../../auth/storage/authStorage.auth';
import {
    ONBOARDING_SLIDES,
    type OnboardingSlide,
} from '../data/slides.onboarding';
import { onboardingStyles as styles } from '../styles/onboardingStyles.onboarding';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

type Props = NativeStackScreenProps<RootStackParamList, 'Onboarding'>;

function GoogleGMark() {
    return (
        <View style={styles.googleMarkBox}>
            <Text style={styles.googleGText}>G</Text>
        </View>
    );
}

function MailIconMark() {
    return (
        <View style={styles.mailIconBox}>
            <View style={styles.mailFlap} />
        </View>
    );
}

function OnboardingIllustration() {
    return (
        <View style={styles.heroIllustrationWrap}>
            {/* Soft pastel background blob */}
            <View style={styles.blobBg} />

            {/* Top sparkle & gear */}
            <Text style={styles.sparkleTop}>✦</Text>
            <View style={styles.gearBadge}>
                <View style={styles.gearInner} />
            </View>

            {/* Clock badge top-right */}
            <View style={styles.clockOuter}>
                <View style={styles.clockInner}>
                    <View style={styles.clockHandHour} />
                    <View style={styles.clockHandMin} />
                </View>
            </View>

            {/* Tilted Phone Card */}
            <View style={styles.phoneFrame}>
                <View style={styles.phoneScreen}>
                    <View style={styles.phoneSpeaker} />

                    {/* Kid Avatar Box */}
                    <View style={styles.avatarCard}>
                        <View style={styles.avatarHair} />
                        <View style={styles.avatarFace}>
                            <View style={styles.avatarEyesRow}>
                                <View style={styles.avatarEye} />
                                <View style={styles.avatarEye} />
                            </View>
                            <View style={styles.avatarSmile} />
                        </View>
                        <View style={styles.avatarShirt} />
                    </View>

                    {/* Placeholder bars */}
                    <View style={styles.lineLong} />
                    <View style={styles.lineMedium} />
                    <View style={styles.lineShort} />
                </View>
            </View>

            {/* Left Green APP Toggle Pill */}
            <View style={styles.appToggleBadge}>
                <Text style={styles.appToggleText}>APP</Text>
                <View style={styles.appToggleKnob} />
            </View>

            {/* Right Time Limit Pill */}
            <View style={styles.timeLimitBadge}>
                <Text style={styles.hourglassIcon}>⏳</Text>
                <Text style={styles.timeLimitText}>1h 5min</Text>
            </View>
        </View>
    );
}

export default function OnboardingScreen({ navigation }: Props) {
    const [activeIndex, setActiveIndex] = useState(0);
    const flatListRef = useRef<FlatList<OnboardingSlide>>(null);

    const handleGoogleAuth = async () => {
        await saveAuthSession('google_demo_token', {
            email: 'parent.google@example.com',
            provider: 'google',
        });
        Alert.alert('Success', 'Signed in with Google');
        navigation.reset({
            index: 0,
            routes: [{ name: 'Home' }],
        });
    };

    const handleDotPress = (index: number) => {
        setActiveIndex(index);
        flatListRef.current?.scrollToIndex({ index, animated: true });
    };

    const handleMomentumScrollEnd = (event: {
        nativeEvent: { contentOffset: { x: number } };
    }) => {
        const nextIndex = Math.round(event.nativeEvent.contentOffset.x / SCREEN_WIDTH);
        if (
            nextIndex >= 0 &&
            nextIndex < ONBOARDING_SLIDES.length &&
            nextIndex !== activeIndex
        ) {
            setActiveIndex(nextIndex);
        }
    };

    const renderSlide = ({ item }: ListRenderItemInfo<OnboardingSlide>) => (
        <View style={[styles.slideItem, { width: SCREEN_WIDTH }]}>
            <View style={styles.heroBox}>
                <OnboardingIllustration />
            </View>

            <View style={styles.textBlock}>
                <Text style={styles.title}>{item.title}</Text>
                <Text style={styles.subtitle}>{item.subtitle}</Text>
            </View>
        </View>
    );

    return (
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
            <StatusBar barStyle="dark-content" />

            <View style={styles.container}>
                {/* Top Skip Bar */}
                <View style={styles.topBar}>
                    <TouchableOpacity
                        onPress={() => navigation.navigate('Login')}
                        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                        <Text style={styles.skipText}>Skip</Text>
                    </TouchableOpacity>
                </View>

                {/* Swipeable Hero + Title + Subtitle */}
                <FlatList
                    ref={flatListRef}
                    data={ONBOARDING_SLIDES}
                    keyExtractor={(_, index) => String(index)}
                    renderItem={renderSlide}
                    horizontal
                    pagingEnabled
                    showsHorizontalScrollIndicator={false}
                    bounces={false}
                    onMomentumScrollEnd={handleMomentumScrollEnd}
                    getItemLayout={(_, index) => ({
                        length: SCREEN_WIDTH,
                        offset: SCREEN_WIDTH * index,
                        index,
                    })}
                    style={styles.carousel}
                />

                {/* Pagination Dots */}
                <View style={styles.dotsRow}>
                    {ONBOARDING_SLIDES.map((_, idx) => (
                        <TouchableOpacity
                            key={idx}
                            onPress={() => handleDotPress(idx)}
                            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                            style={[styles.dot, idx === activeIndex && styles.activeDot]}
                        />
                    ))}
                </View>

                {/* Bottom Actions & Legal */}
                <View style={styles.bottomSection}>
                    <View style={styles.actionRow}>
                        <TouchableOpacity
                            style={styles.googleBtn}
                            activeOpacity={0.85}
                            onPress={handleGoogleAuth}>
                            <GoogleGMark />
                            <Text style={styles.googleText}>Google</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={styles.signUpOutlineBtn}
                            activeOpacity={0.85}
                            onPress={() => navigation.navigate('Register')}>
                            <MailIconMark />
                            <Text style={styles.signUpOutlineText}>Sign up</Text>
                        </TouchableOpacity>
                    </View>

                    <Text style={styles.legalText}>
                        By signing up, you agree to the{' '}
                        <Text
                            style={styles.linkText}
                            onPress={() =>
                                Alert.alert('Terms of Service', 'Opening Terms of Service...')
                            }>
                            Terms of Service
                        </Text>{' '}
                        and{' '}
                        <Text
                            style={styles.linkText}
                            onPress={() =>
                                Alert.alert('Privacy Policy', 'Opening Privacy Policy...')
                            }>
                            Privacy Policy
                        </Text>
                    </Text>

                    <View style={styles.signInPrompt}>
                        <Text style={styles.mutedText}>Already have an account? </Text>
                        <TouchableOpacity
                            onPress={() => navigation.navigate('Login')}
                            hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}>
                            <Text style={styles.signInLink}>Sign in</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </View>
        </SafeAreaView>
    );
}