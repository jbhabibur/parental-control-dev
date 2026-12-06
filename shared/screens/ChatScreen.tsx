import React, { useCallback, useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    AppState,
    FlatList,
    Image,
    Keyboard,
    KeyboardAvoidingView,
    LayoutAnimation,
    Modal,
    NativeModules,
    NativeScrollEvent,
    NativeSyntheticEvent,
    Platform,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    UIManager,
    View,
} from "react-native";

if (
    Platform.OS === "android" &&
    UIManager.setLayoutAnimationEnabledExperimental
) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
}

const SMOOTH_KEYBOARD_ANIM = LayoutAnimation.create(
    220,
    LayoutAnimation.Types.easeInEaseOut,
    LayoutAnimation.Properties.opacity,
);

// ==================== TYPES ====================

export type ChatSenderRole = "PARENT" | "CHILD";
export type ChatMessageType = "TEXT" | "IMAGE" | "TEXT_AND_IMAGE" | "QUICK_REPLY";

export interface ChatReplyPreview {
    id: string;
    senderRole: ChatSenderRole;
    messageType: ChatMessageType;
    body: string | null;
    imageUrl: string | null;
    thumbnailUrl: string | null;
    createdAt: string;
}

export interface ChildChatMessage {
    id: string;
    childDeviceId: string;
    senderRole: ChatSenderRole;
    messageType: ChatMessageType;
    body: string | null;
    imageUrl: string | null;
    thumbnailUrl: string | null;
    mimeType?: string | null;
    fileSize?: number | null;
    replyToId?: string | null;
    replyTo?: ChatReplyPreview | null;
    deliveredAt?: string | null;
    readAt?: string | null;
    isDeleted?: boolean;
    createdAt: string;
}

export interface ChatPolicyState {
    allowChildReply: boolean;
    isReplyAllowedNow: boolean;
    replyDisabledUntil: string | null;
    replyDisabledReason: string | null;
}

export interface PickedChatImage {
    uri: string;
    name?: string | null;
    type?: string | null;
    size?: number | null;
}

export interface ChatScreenProps {
    route?: {
        params?: {
            childDeviceId?: string | null;
            role?: ChatSenderRole | null;
            peerName?: string | null;
            authToken?: string | null;
            apiBaseUrl?: string | null;
            quickReplies?: string[] | null;
        } | null;
    } | null;
    navigation?: any;
    childDeviceId?: string | null;
    role?: ChatSenderRole | null;
    peerName?: string | null;
    authToken?: string | null;
    apiBaseUrl?: string | null;
    quickReplies?: string[] | null;
    socket?: any;
    onPickImage?: () => Promise<PickedChatImage | null>;
    onClose?: () => void;
    showHeader?: boolean;
}

// ==================== SAFE STRING & API HELPERS ====================

const DEFAULT_API_BASE_URL = "http://10.0.2.2:5000/api";
const INITIAL_CHAT_LIMIT = 30;
const OLDER_CHAT_BATCH_SIZE = 30;

const DEFAULT_CHILD_QUICK_REPLIES = [
    "I'm on my way",
    "At school",
    "Reached safely",
    "Call me please",
];

function toNonEmptyString(value: unknown, fallback = ""): string {
    if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : fallback;
    }
    return fallback;
}

function toOptionalToken(value: unknown): string | undefined {
    if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : undefined;
    }
    return undefined;
}

function formatMessageTime(isoDate: unknown): string {
    const safeInput = toNonEmptyString(isoDate);
    const parsed = safeInput ? new Date(safeInput) : new Date();
    const validDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    return validDate.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
    });
}

function getDateKey(isoDate: unknown): string {
    const safeInput = toNonEmptyString(isoDate);
    const d = safeInput ? new Date(safeInput) : new Date();
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDateLabel(isoDate: unknown): string {
    const safeInput = toNonEmptyString(isoDate);
    const d = safeInput ? new Date(safeInput) : new Date();
    if (Number.isNaN(d.getTime())) return "Today";
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (key === todayKey) return "Today";
    if (key === yesterdayKey) return "Yesterday";
    return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

function resolveChatImageUri(
    rawUrl: string | null | undefined,
    apiBaseUrl: string | null | undefined,
): string | null {
    const trimmed = toNonEmptyString(rawUrl);
    if (!trimmed) return null;

    const safeBase = toNonEmptyString(apiBaseUrl, DEFAULT_API_BASE_URL);
    const serverOrigin = safeBase.replace(/\/+$/, "").replace(/\/api$/i, "");
    const uploadsMatch = trimmed.match(/\/uploads\/chat\/.+$/i);
    if (uploadsMatch && typeof uploadsMatch[0] === "string") {
        return `${serverOrigin}${uploadsMatch[0]}`;
    }
    if (trimmed.startsWith("/")) {
        return `${serverOrigin}${trimmed}`;
    }
    return trimmed;
}

async function requestChatApi(
    baseUrl: string | null | undefined,
    path: string,
    options: {
        method?: "GET" | "POST" | "PATCH" | "DELETE";
        token?: string | null;
        body?: Record<string, any> | FormData;
    } = {},
) {
    const cleanBase = toNonEmptyString(baseUrl, DEFAULT_API_BASE_URL).replace(
        /\/+$/,
        "",
    );
    const safePath = toNonEmptyString(path);
    const cleanPath = safePath.startsWith("/") ? safePath : `/${safePath}`;
    const isFormData =
        typeof FormData !== "undefined" && options.body instanceof FormData;

    const headers: Record<string, string> = {
        Accept: "application/json",
    };

    if (!isFormData) {
        headers["Content-Type"] = "application/json";
    }

    const cleanToken = toOptionalToken(options.token);
    if (cleanToken) {
        headers.Authorization = `Bearer ${cleanToken}`;
    }

    const methodStr: string = toNonEmptyString(options.method, "GET");

    const response = await fetch(`${cleanBase}${cleanPath}`, {
        method: methodStr,
        headers,
        body: isFormData
            ? (options.body as FormData)
            : options.body !== undefined
                ? JSON.stringify(options.body)
                : undefined,
    });

    let data: any = null;
    try {
        data = await response.json();
    } catch {
        data = null;
    }

    if (!response.ok) {
        const errMessage = toNonEmptyString(
            data?.message,
            `Request failed with status ${response.status}`,
        );
        const err: any = new Error(errMessage);
        err.status = response.status;
        err.data = data;
        throw err;
    }

    return data;
}

// ==================== FULL SCREEN ====================

export default function ChatScreen(props: ChatScreenProps) {
    const params = props.route?.params ?? undefined;

    const childDeviceId: string = toNonEmptyString(
        props.childDeviceId ?? params?.childDeviceId ?? "",
    );

    const role: ChatSenderRole =
        (props.role ?? params?.role) === "CHILD" ? "CHILD" : "PARENT";
    const isParent = role === "PARENT";

    // Parent chat shows child info; Child chat shows parent info
    const peerName: string = toNonEmptyString(
        props.peerName ?? params?.peerName,
        isParent ? "Child Device" : "Parent",
    );

    const authToken: string | undefined = toOptionalToken(
        props.authToken ?? params?.authToken,
    );

    const apiBaseUrl: string = toNonEmptyString(
        props.apiBaseUrl ?? params?.apiBaseUrl,
        DEFAULT_API_BASE_URL,
    );

    const rawQuickReplies = props.quickReplies ?? params?.quickReplies;
    const quickReplies: string[] = Array.isArray(rawQuickReplies)
        ? rawQuickReplies.map((q) => toNonEmptyString(q)).filter(Boolean)
        : DEFAULT_CHILD_QUICK_REPLIES;

    const socket = props.socket || null;
    const showHeader = props.showHeader !== false;

    const [messages, setMessages] = useState<ChildChatMessage[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [sending, setSending] = useState<boolean>(false);
    const [updatingPolicy, setUpdatingPolicy] = useState<boolean>(false);

    // Pagination / 30+ message history loading state
    const [fetchLimit, setFetchLimit] = useState<number>(INITIAL_CHAT_LIMIT);
    const [loadingMore, setLoadingMore] = useState<boolean>(false);
    const [hasMoreOlder, setHasMoreOlder] = useState<boolean>(false);

    const [inputText, setInputText] = useState<string>("");
    const [selectedImage, setSelectedImage] = useState<PickedChatImage | null>(
        null,
    );
    const [replyTarget, setReplyTarget] = useState<ChildChatMessage | null>(null);
    const [peerTyping, setPeerTyping] = useState<boolean>(false);
    const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
    const [settingsVisible, setSettingsVisible] = useState<boolean>(false);
    const [previewImageUri, setPreviewImageUri] = useState<string | null>(null);
    const [showScrollDown, setShowScrollDown] = useState<boolean>(false);
    const [keyboardHeight, setKeyboardHeight] = useState<number>(0);

    const [chatPolicy, setChatPolicy] = useState<ChatPolicyState>({
        allowChildReply: true,
        isReplyAllowedNow: true,
        replyDisabledUntil: null,
        replyDisabledReason: null,
    });

    const flatListRef = useRef<FlatList<ChildChatMessage>>(null);
    const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scrollLoadLockRef = useRef<boolean>(false);
    const initialScrollDoneRef = useRef<boolean>(false);
    const updatingPolicyRef = useRef<boolean>(false);

    const canSend = isParent || chatPolicy.isReplyAllowedNow;

    const disabledReasonText: string = toNonEmptyString(
        chatPolicy.replyDisabledReason,
        "Replies disabled · Alert only",
    );

    const headerStatusText: string = peerTyping
        ? `${peerName} is typing...`
        : isParent
            ? chatPolicy.isReplyAllowedNow
                ? "Child · Reply enabled"
                : "Child · Alert-only (Reply off)"
            : chatPolicy.isReplyAllowedNow
                ? "Parent · Connected"
                : `Parent · ${disabledReasonText}`;

    const scrollToBottom = useCallback((animated = true) => {
        requestAnimationFrame(() => {
            flatListRef.current?.scrollToEnd({ animated });
        });
    }, []);

    const playSoundIfAllowed = useCallback(() => {
        if (!soundEnabled || AppState.currentState !== "active") return;
        try {
            NativeModules.ChatHelperModule?.playChatSound?.();
        } catch { }
    }, [soundEnabled]);

    // Smoothly adjust messages upward when keyboard opens/closes
    useEffect(() => {
        const showEvent =
            Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
        const hideEvent =
            Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

        const showSub = Keyboard.addListener(showEvent, (e) => {
            const h =
                typeof e?.endCoordinates?.height === "number"
                    ? e.endCoordinates.height
                    : 0;
            LayoutAnimation.configureNext(SMOOTH_KEYBOARD_ANIM);
            setKeyboardHeight(h);
            setShowScrollDown(false);
            setTimeout(() => scrollToBottom(true), 90);
            setTimeout(() => scrollToBottom(true), 240);
        });

        const hideSub = Keyboard.addListener(hideEvent, () => {
            LayoutAnimation.configureNext(SMOOTH_KEYBOARD_ANIM);
            setKeyboardHeight(0);
        });

        return () => {
            showSub.remove();
            hideSub.remove();
        };
    }, [scrollToBottom]);

    const loadMessages = useCallback(
        async (options?: {
            silent?: boolean;
            limitOverride?: number;
            loadingOlder?: boolean;
        }) => {
            const silent = Boolean(options?.silent);
            const isLoadingOlder = Boolean(options?.loadingOlder);
            const effectiveLimit =
                typeof options?.limitOverride === "number" && options.limitOverride > 0
                    ? options.limitOverride
                    : fetchLimit;

            if (!childDeviceId) {
                if (!silent) setLoading(false);
                setLoadingMore(false);
                scrollLoadLockRef.current = false;
                return;
            }

            try {
                if (!silent && !isLoadingOlder) setLoading(true);
                if (isLoadingOlder) setLoadingMore(true);

                const oldestMsg = messages.length > 0 ? messages[0] : null;
                const beforeParam =
                    isLoadingOlder && toNonEmptyString(oldestMsg?.createdAt)
                        ? `&before=${encodeURIComponent(toNonEmptyString(oldestMsg?.createdAt))}`
                        : "";

                const res = await requestChatApi(
                    apiBaseUrl,
                    `/chat/${childDeviceId}/messages?limit=${effectiveLimit}${beforeParam}`,
                    { method: "GET", token: authToken },
                );

                const fetchedMessages: ChildChatMessage[] = Array.isArray(
                    res?.data?.messages,
                )
                    ? res.data.messages
                    : [];
                const fetchedPolicy: ChatPolicyState = {
                    allowChildReply:
                        typeof res?.data?.chatPolicy?.allowChildReply === "boolean"
                            ? res.data.chatPolicy.allowChildReply
                            : true,
                    isReplyAllowedNow:
                        typeof res?.data?.chatPolicy?.isReplyAllowedNow === "boolean"
                            ? res.data.chatPolicy.isReplyAllowedNow
                            : true,
                    replyDisabledUntil:
                        typeof res?.data?.chatPolicy?.replyDisabledUntil === "string"
                            ? res.data.chatPolicy.replyDisabledUntil
                            : null,
                    replyDisabledReason:
                        typeof res?.data?.chatPolicy?.replyDisabledReason === "string"
                            ? res.data.chatPolicy.replyDisabledReason
                            : null,
                };

                let shouldMarkRead = !silent && !isLoadingOlder;
                let combinedCount = fetchedMessages.length;

                setMessages((prev: ChildChatMessage[]) => {
                    if (prev.length === 0) {
                        combinedCount = fetchedMessages.length;
                        return fetchedMessages;
                    }

                    const byId = new Map<string, ChildChatMessage>();
                    for (const m of prev) byId.set(toNonEmptyString(m.id), m);
                    for (const m of fetchedMessages) byId.set(toNonEmptyString(m.id), m);

                    const merged = Array.from(byId.values()).sort(
                        (a, b) =>
                            new Date(toNonEmptyString(a.createdAt)).getTime() -
                            new Date(toNonEmptyString(b.createdAt)).getTime(),
                    );
                    combinedCount = merged.length;

                    if (
                        merged.length === prev.length &&
                        merged.every(
                            (m, idx) =>
                                m.id === prev[idx].id &&
                                m.readAt === prev[idx].readAt &&
                                m.isDeleted === prev[idx].isDeleted,
                        )
                    ) {
                        return prev;
                    }

                    if (!isLoadingOlder) {
                        const hasNewIncoming = merged.some(
                            (m) => m.senderRole !== role && !prev.some((p) => p.id === m.id),
                        );
                        if (hasNewIncoming) {
                            shouldMarkRead = true;
                            playSoundIfAllowed();
                            setTimeout(() => scrollToBottom(true), 80);
                        } else if (merged.length > prev.length && !silent) {
                            setTimeout(() => scrollToBottom(true), 80);
                        }
                    }

                    return merged;
                });

                const backendHasMore =
                    typeof res?.data?.hasMore === "boolean"
                        ? res.data.hasMore
                        : fetchedMessages.length >= effectiveLimit;
                setHasMoreOlder(combinedCount >= INITIAL_CHAT_LIMIT && backendHasMore);

                if (!updatingPolicyRef.current) {
                    setChatPolicy(fetchedPolicy);
                }

                if (shouldMarkRead && AppState.currentState === "active") {
                    await requestChatApi(apiBaseUrl, `/chat/${childDeviceId}/read`, {
                        method: "PATCH",
                        token: authToken,
                        body: { readerRole: role },
                    }).catch(() => { });
                }

                if (!silent && !isLoadingOlder) {
                    setTimeout(() => {
                        scrollToBottom(false);
                        initialScrollDoneRef.current = true;
                    }, 80);
                }
            } catch (err: any) {
                console.error(
                    "Failed to load chat:",
                    toNonEmptyString(err?.message, "Unknown error"),
                );
            } finally {
                if (!silent && !isLoadingOlder) setLoading(false);
                setLoadingMore(false);
                scrollLoadLockRef.current = false;
            }
        },
        [
            childDeviceId,
            apiBaseUrl,
            authToken,
            role,
            fetchLimit,
            messages,
            scrollToBottom,
            playSoundIfAllowed,
        ],
    );

    // Trigger loading older messages (after 30 chats) when scrolled or button pressed
    const triggerLoadMoreMessages = useCallback(() => {
        if (loading || loadingMore || scrollLoadLockRef.current) return;
        if (messages.length < INITIAL_CHAT_LIMIT) return;
        scrollLoadLockRef.current = true;
        const nextLimit = fetchLimit + OLDER_CHAT_BATCH_SIZE;
        setFetchLimit(nextLimit);
        loadMessages({
            silent: true,
            limitOverride: OLDER_CHAT_BATCH_SIZE,
            loadingOlder: true,
        });
    }, [loading, loadingMore, messages.length, fetchLimit, loadMessages]);

    const handleListScroll = useCallback(
        (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            const offsetY = e?.nativeEvent?.contentOffset?.y ?? 0;
            const contentHeight = e?.nativeEvent?.contentSize?.height ?? 0;
            const layoutHeight = e?.nativeEvent?.layoutMeasurement?.height ?? 0;
            const distanceFromBottom = contentHeight - (offsetY + layoutHeight);
            setShowScrollDown(distanceFromBottom > 180);
            if (offsetY <= 40 && messages.length >= INITIAL_CHAT_LIMIT) {
                triggerLoadMoreMessages();
            }
        },
        [messages.length, triggerLoadMoreMessages],
    );

    useEffect(() => {
        initialScrollDoneRef.current = false;
        loadMessages();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [childDeviceId, apiBaseUrl, authToken, role]);

    useEffect(() => {
        if (!childDeviceId) return;
        const interval = setInterval(() => {
            if (AppState.currentState === "active") {
                loadMessages({ silent: true, limitOverride: INITIAL_CHAT_LIMIT });
            }
        }, 3000);
        return () => clearInterval(interval);
    }, [childDeviceId, loadMessages]);

    useEffect(() => {
        if (!childDeviceId) return;
        const syncActive = (state: string) => {
            try {
                NativeModules.ChatHelperModule?.setActiveChat?.(
                    state === "active" ? childDeviceId : null,
                );
            } catch { }
        };
        syncActive(toNonEmptyString(AppState.currentState, "active"));
        const sub = AppState.addEventListener("change", (nextState) => {
            const safeState = toNonEmptyString(nextState, "active");
            syncActive(safeState);
            if (safeState === "active") {
                loadMessages({ silent: true, limitOverride: INITIAL_CHAT_LIMIT });
            }
        });

        try {
            NativeModules.ChatHelperModule?.getChatSoundEnabled?.()
                ?.then((enabled: boolean) => {
                    if (typeof enabled === "boolean") setSoundEnabled(enabled);
                })
                ?.catch(() => { });
        } catch { }

        return () => {
            sub.remove();
            try {
                NativeModules.ChatHelperModule?.setActiveChat?.(null);
            } catch { }
        };
    }, [childDeviceId, loadMessages]);

    const handleToggleSound = (nextEnabled: boolean) => {
        const safeEnabled = Boolean(nextEnabled);
        setSoundEnabled(safeEnabled);
        try {
            NativeModules.ChatHelperModule?.setChatSoundEnabled?.(safeEnabled);
        } catch { }
    };

    useEffect(() => {
        if (!socket || !childDeviceId) return;
        const oppositeRole: ChatSenderRole = isParent ? "CHILD" : "PARENT";

        const handleNewMessage = (payload: any) => {
            const payloadDeviceId = toNonEmptyString(payload?.childDeviceId);
            if (payloadDeviceId !== childDeviceId || !payload?.message) return;
            const incoming: ChildChatMessage = payload.message;

            setMessages((prev: ChildChatMessage[]) => {
                if (prev.some((m: ChildChatMessage) => m.id === incoming.id)) return prev;
                return [...prev, incoming];
            });

            if (
                incoming.senderRole === oppositeRole &&
                AppState.currentState === "active"
            ) {
                playSoundIfAllowed();
                requestChatApi(apiBaseUrl, `/chat/${childDeviceId}/read`, {
                    method: "PATCH",
                    token: authToken,
                    body: { readerRole: role },
                }).catch(() => { });
            }
            setTimeout(() => scrollToBottom(true), 80);
        };

        const handlePolicyUpdated = (payload: any) => {
            if (toNonEmptyString(payload?.childDeviceId) !== childDeviceId) return;
            const allowedNow = Boolean(payload?.isReplyAllowedNow);
            setChatPolicy({
                allowChildReply: Boolean(payload?.allowChildReply),
                isReplyAllowedNow: allowedNow,
                replyDisabledUntil:
                    typeof payload?.replyDisabledUntil === "string"
                        ? payload.replyDisabledUntil
                        : null,
                replyDisabledReason:
                    typeof payload?.replyDisabledReason === "string"
                        ? payload.replyDisabledReason
                        : null,
            });

            if (!isParent && !allowedNow) {
                setSelectedImage(null);
                setReplyTarget(null);
            }
        };

        const handleRulesUpdated = (payload: any) => {
            const targetId = toNonEmptyString(
                payload?.deviceId ?? payload?.childDeviceId,
            );
            if (targetId !== childDeviceId) return;

            if (typeof payload?.isReplyAllowedNow === "boolean") {
                setChatPolicy((prev: ChatPolicyState) => ({
                    ...prev,
                    allowChildReply:
                        typeof payload?.allowChildReply === "boolean"
                            ? payload.allowChildReply
                            : prev.allowChildReply,
                    isReplyAllowedNow: Boolean(payload.isReplyAllowedNow),
                    replyDisabledUntil:
                        typeof payload?.replyDisabledUntil === "string"
                            ? payload.replyDisabledUntil
                            : prev.replyDisabledUntil,
                    replyDisabledReason:
                        typeof payload?.replyDisabledReason === "string"
                            ? payload.replyDisabledReason
                            : prev.replyDisabledReason,
                }));
            }
        };

        const handleMessagesRead = (payload: any) => {
            if (toNonEmptyString(payload?.childDeviceId) !== childDeviceId) return;
            if (payload?.readerRole !== oppositeRole) return;
            const readAt: string = toNonEmptyString(
                payload?.readAt,
                new Date().toISOString(),
            );

            setMessages((prev: ChildChatMessage[]) =>
                prev.map((m: ChildChatMessage) =>
                    m.senderRole === role && !m.readAt ? { ...m, readAt } : m,
                ),
            );
        };

        const handleMessageDeleted = (payload: any) => {
            const deletedId = toNonEmptyString(payload?.messageId);
            if (
                toNonEmptyString(payload?.childDeviceId) !== childDeviceId ||
                !deletedId
            ) {
                return;
            }
            setMessages((prev: ChildChatMessage[]) =>
                prev.map((m: ChildChatMessage) =>
                    m.id === deletedId
                        ? {
                            ...m,
                            isDeleted: true,
                            body: null,
                            imageUrl: null,
                            thumbnailUrl: null,
                        }
                        : m,
                ),
            );
        };

        const handleTyping = (payload: any) => {
            if (toNonEmptyString(payload?.childDeviceId) !== childDeviceId) return;
            if (payload?.senderRole === oppositeRole) {
                setPeerTyping(Boolean(payload?.isTyping));
            }
        };

        const handleConnect = () => {
            loadMessages({ silent: true, limitOverride: INITIAL_CHAT_LIMIT });
        };

        socket.on("connect", handleConnect);
        socket.on("chat:new_message", handleNewMessage);
        socket.on("chat:reply_policy_updated", handlePolicyUpdated);
        socket.on("child:rules_updated", handleRulesUpdated);
        socket.on("chat:messages_read", handleMessagesRead);
        socket.on("chat:message_deleted", handleMessageDeleted);
        socket.on("chat:typing", handleTyping);

        return () => {
            socket.off("connect", handleConnect);
            socket.off("chat:new_message", handleNewMessage);
            socket.off("chat:reply_policy_updated", handlePolicyUpdated);
            socket.off("child:rules_updated", handleRulesUpdated);
            socket.off("chat:messages_read", handleMessagesRead);
            socket.off("chat:message_deleted", handleMessageDeleted);
            socket.off("chat:typing", handleTyping);
        };
    }, [
        socket,
        childDeviceId,
        apiBaseUrl,
        authToken,
        role,
        isParent,
        scrollToBottom,
        loadMessages,
        playSoundIfAllowed,
    ]);

    const emitTyping = (isTyping: boolean) => {
        if (!socket || !canSend) return;
        socket.emit(
            "chat:typing",
            isParent
                ? { deviceId: childDeviceId, isTyping: Boolean(isTyping) }
                : { isTyping: Boolean(isTyping) },
        );
    };

    const handleTextChange = (text: string) => {
        if (!canSend) return;
        setInputText(typeof text === "string" ? text : "");
        emitTyping(true);

        if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current);
        }
        typingTimeoutRef.current = setTimeout(() => {
            emitTyping(false);
        }, 1500);
    };

    const handlePickPhoto = async () => {
        if (!canSend) {
            Alert.alert("Replies Disabled", disabledReasonText);
            return;
        }
        let picked: PickedChatImage | null = null;
        if (typeof props.onPickImage === "function") {
            picked = await props.onPickImage();
        } else if (typeof NativeModules.ChatHelperModule?.pickImage === "function") {
            try {
                picked = await NativeModules.ChatHelperModule.pickImage();
            } catch (err: any) {
                Alert.alert(
                    "Image Picker",
                    toNonEmptyString(err?.message, "Could not pick image."),
                );
                return;
            }
        } else {
            Alert.alert(
                "Image Picker",
                "Image picker is not available on this device.",
            );
            return;
        }

        const pickedUri = toNonEmptyString(picked?.uri);
        if (pickedUri) {
            if (typeof picked?.size === "number" && picked.size > 5 * 1024 * 1024) {
                Alert.alert(
                    "Image Too Large",
                    "Please choose an image smaller than 5 MB.",
                );
                return;
            }
            setSelectedImage({
                uri: pickedUri,
                name: toNonEmptyString(picked?.name) || null,
                type: toNonEmptyString(picked?.type) || null,
                size: typeof picked?.size === "number" ? picked.size : null,
            });
        }
    };

    const dispatchMessage = async (params: {
        text?: string | null;
        image?: PickedChatImage | null;
        messageType?: ChatMessageType | null;
    }) => {
        if (!childDeviceId || sending) return;
        if (!canSend) {
            Alert.alert("Replies Disabled", disabledReasonText);
            return;
        }

        const rawText = params.text !== undefined ? params.text : inputText;
        const trimmedBody = toNonEmptyString(rawText);
        const imgToSend = params.image !== undefined ? params.image : selectedImage;
        const imgUri = toNonEmptyString(imgToSend?.uri);

        if (!trimmedBody && !imgUri) return;

        const safeMessageType: string = toNonEmptyString(
            params.messageType,
            imgUri ? (trimmedBody ? "TEXT_AND_IMAGE" : "IMAGE") : "TEXT",
        );

        const safeReplyId = toOptionalToken(replyTarget?.id);
        const isTextOnly = !imgUri;
        const tempId = isTextOnly ? `temp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` : "";

        if (isTextOnly) {
            const optimisticMsg: ChildChatMessage = {
                id: tempId,
                childDeviceId,
                senderRole: role,
                messageType: safeMessageType as ChatMessageType,
                body: trimmedBody,
                imageUrl: null,
                thumbnailUrl: null,
                replyToId: safeReplyId || null,
                createdAt: new Date().toISOString(),
            };
            setMessages((prev: ChildChatMessage[]) => [...prev, optimisticMsg]);
            if (params.text === undefined) {
                setInputText("");
            }
            setReplyTarget(null);
            setTimeout(() => scrollToBottom(true), 40);
        }

        try {
            if (!isTextOnly) {
                setSending(true);
            }
            emitTyping(false);

            let res: any;

            if (imgUri) {
                const formData = new FormData();
                formData.append("senderRole", toNonEmptyString(role, "PARENT"));
                if (trimmedBody) {
                    formData.append("body", trimmedBody);
                }
                formData.append("messageType", safeMessageType);

                if (safeReplyId) {
                    formData.append("replyToId", safeReplyId);
                }

                const normalizedUri: string =
                    imgUri.startsWith("file://") || imgUri.startsWith("content://")
                        ? imgUri
                        : `file://${imgUri}`;

                const fileName: string = toNonEmptyString(
                    imgToSend?.name,
                    `${role.toLowerCase()}_chat_${Date.now()}.jpg`,
                );

                const mimeType: string = toNonEmptyString(
                    imgToSend?.type,
                    "image/jpeg",
                );

                formData.append("image", {
                    uri: normalizedUri,
                    name: fileName,
                    type: mimeType,
                } as any);

                res = await requestChatApi(
                    apiBaseUrl,
                    `/chat/${childDeviceId}/messages`,
                    {
                        method: "POST",
                        token: authToken,
                        body: formData,
                    },
                );
            } else {
                res = await requestChatApi(
                    apiBaseUrl,
                    `/chat/${childDeviceId}/messages`,
                    {
                        method: "POST",
                        token: authToken,
                        body: {
                            senderRole: role,
                            messageType: safeMessageType,
                            body: trimmedBody,
                            replyToId: safeReplyId,
                        },
                    },
                );
            }

            const created: ChildChatMessage | undefined = res?.data;
            const createdId = toNonEmptyString(created?.id);
            if (created && createdId) {
                setMessages((prev: ChildChatMessage[]) => {
                    const withoutTemp = tempId
                        ? prev.filter((m: ChildChatMessage) => m.id !== tempId)
                        : prev;
                    return withoutTemp.some((m: ChildChatMessage) => m.id === createdId)
                        ? withoutTemp
                        : [...withoutTemp, created];
                });
            }

            if (!isTextOnly) {
                if (params.text === undefined) {
                    setInputText("");
                }
                if (params.image === undefined) {
                    setSelectedImage(null);
                }
                setReplyTarget(null);
                setTimeout(() => scrollToBottom(true), 80);
            }
        } catch (err: any) {
            if (tempId) {
                setMessages((prev: ChildChatMessage[]) =>
                    prev.filter((m: ChildChatMessage) => m.id !== tempId),
                );
                if (params.text === undefined) {
                    setInputText(trimmedBody);
                }
            }
            Alert.alert(
                "Error",
                toNonEmptyString(
                    err?.data?.message ?? err?.message,
                    "Failed to send message",
                ),
            );
        } finally {
            setSending(false);
        }
    };

    const handleToggleChildReply = async (nextAllowReply: boolean) => {
        if (!isParent || !childDeviceId || updatingPolicyRef.current) return;
        const safeAllow = Boolean(nextAllowReply);
        const prevPolicy = chatPolicy;

        // Optimistically update immediately so Android Switch doesn't bounce back and forth
        updatingPolicyRef.current = true;
        setUpdatingPolicy(true);
        setChatPolicy((prev: ChatPolicyState) => ({
            ...prev,
            allowChildReply: safeAllow,
            isReplyAllowedNow: safeAllow,
            replyDisabledReason: safeAllow
                ? null
                : "Replies are currently turned off by parent.",
        }));

        try {
            const res = await requestChatApi(
                apiBaseUrl,
                `/chat/${childDeviceId}/reply-policy`,
                {
                    method: "PATCH",
                    token: authToken,
                    body: {
                        allowChildReply: safeAllow,
                        replyDisabledReason: safeAllow
                            ? undefined
                            : "Replies are currently turned off by parent.",
                    },
                },
            );
            if (res?.data) {
                setChatPolicy({
                    allowChildReply:
                        typeof res.data.allowChildReply === "boolean"
                            ? res.data.allowChildReply
                            : safeAllow,
                    isReplyAllowedNow:
                        typeof res.data.isReplyAllowedNow === "boolean"
                            ? res.data.isReplyAllowedNow
                            : safeAllow,
                    replyDisabledUntil:
                        typeof res.data.replyDisabledUntil === "string"
                            ? res.data.replyDisabledUntil
                            : null,
                    replyDisabledReason:
                        typeof res.data.replyDisabledReason === "string"
                            ? res.data.replyDisabledReason
                            : null,
                });
            }
        } catch (err: any) {
            setChatPolicy(prevPolicy);
            Alert.alert(
                "Error",
                toNonEmptyString(
                    err?.data?.message ?? err?.message,
                    "Failed to update child reply setting",
                ),
            );
        } finally {
            updatingPolicyRef.current = false;
            setUpdatingPolicy(false);
        }
    };

    const handleDeleteMessage = (item: ChildChatMessage) => {
        const targetId = toNonEmptyString(item?.id);
        if (item?.isDeleted || !targetId) return;
        Alert.alert("Delete Message", "Delete this message?", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Delete",
                style: "destructive",
                onPress: async () => {
                    try {
                        await requestChatApi(
                            apiBaseUrl,
                            `/chat/${childDeviceId}/messages/${targetId}`,
                            { method: "DELETE", token: authToken },
                        );
                        setMessages((prev: ChildChatMessage[]) =>
                            prev.map((m: ChildChatMessage) =>
                                m.id === targetId
                                    ? {
                                        ...m,
                                        isDeleted: true,
                                        body: null,
                                        imageUrl: null,
                                        thumbnailUrl: null,
                                    }
                                    : m,
                            ),
                        );
                    } catch (err: any) {
                        Alert.alert(
                            "Error",
                            toNonEmptyString(err?.message, "Could not delete message"),
                        );
                    }
                },
            },
        ]);
    };

    const handleHeaderClose = () => {
        if (typeof props.onClose === "function") {
            props.onClose();
            return;
        }
        if (typeof props.navigation?.goBack === "function") {
            props.navigation.goBack();
        }
    };

    const showHeaderCloseBtn =
        typeof props.onClose === "function" ||
        typeof props.navigation?.goBack === "function";

    const handleLongPressMessage = (item: ChildChatMessage) => {
        if (item.isDeleted) return;
        const isMine = item.senderRole === role;
        const actions: Array<{ text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void }> = [];
        if (canSend) {
            actions.push({ text: "Reply", onPress: () => setReplyTarget(item) });
        }
        if (isMine && !String(item.id).startsWith("temp_")) {
            actions.push({
                text: "Delete",
                style: "destructive",
                onPress: () => handleDeleteMessage(item),
            });
        }
        if (actions.length === 0) return;
        actions.push({ text: "Cancel", style: "cancel" });
        Alert.alert("Message", undefined, actions);
    };

    const renderMessageItem = ({
        item,
        index,
    }: {
        item: ChildChatMessage;
        index: number;
    }) => {
        const isMine = item.senderRole === role;
        const prevMsg = index > 0 ? messages[index - 1] : null;
        const nextMsg = index < messages.length - 1 ? messages[index + 1] : null;

        const currentDateKey = getDateKey(item.createdAt);
        const prevDateKey = prevMsg ? getDateKey(prevMsg.createdAt) : "";
        const showDateHeader = Boolean(currentDateKey && currentDateKey !== prevDateKey);

        const sameAsPrev =
            Boolean(prevMsg) &&
            !showDateHeader &&
            prevMsg!.senderRole === item.senderRole &&
            Math.abs(new Date(item.createdAt).getTime() - new Date(prevMsg!.createdAt).getTime()) < 120000;
        const sameAsNext =
            Boolean(nextMsg) &&
            getDateKey(nextMsg!.createdAt) === currentDateKey &&
            nextMsg!.senderRole === item.senderRole &&
            Math.abs(new Date(nextMsg!.createdAt).getTime() - new Date(item.createdAt).getTime()) < 120000;

        const isLastInGroup = !sameAsNext;
        const isTemp = String(item.id).startsWith("temp_");
        const isSeen = Boolean(toNonEmptyString(item.readAt));

        const imgSrc = resolveChatImageUri(
            item.imageUrl ?? item.thumbnailUrl,
            apiBaseUrl,
        );
        const initials = toNonEmptyString(peerName, isParent ? "C" : "P")
            .slice(0, 1)
            .toUpperCase();
        const replyBody = toNonEmptyString(item.replyTo?.body);
        const replyImg = toNonEmptyString(item.replyTo?.imageUrl);
        const msgBody = toNonEmptyString(item.body);

        return (
            <>
                {showDateHeader && (
                    <View style={styles.datePillWrap}>
                        <View style={styles.datePill}>
                            <Text style={styles.datePillText}>
                                {formatDateLabel(item.createdAt)}
                            </Text>
                        </View>
                    </View>
                )}

                <View
                    style={[
                        styles.messageRow,
                        isMine ? styles.messageRowMine : styles.messageRowPeer,
                        sameAsNext ? styles.messageRowGrouped : null,
                    ]}
                >
                    {!isMine &&
                        (isLastInGroup ? (
                            <View style={styles.avatarBadge}>
                                <Text style={styles.avatarText}>{initials}</Text>
                            </View>
                        ) : (
                            <View style={styles.avatarSpacer} />
                        ))}

                    <TouchableOpacity
                        activeOpacity={0.88}
                        onLongPress={() => handleLongPressMessage(item)}
                        style={[
                            styles.bubble,
                            isMine ? styles.bubbleMine : styles.bubblePeer,
                            isMine && !isLastInGroup ? styles.bubbleMineGrouped : null,
                            !isMine && !isLastInGroup ? styles.bubblePeerGrouped : null,
                        ]}
                    >
                        {item.replyTo && !item.isDeleted && (
                            <View
                                style={[
                                    styles.replyBox,
                                    isMine ? styles.replyBoxMine : styles.replyBoxPeer,
                                ]}
                            >
                                <Text
                                    style={[
                                        styles.replyAuthor,
                                        isMine ? styles.textReplyMine : styles.textReplyPeer,
                                    ]}
                                >
                                    {item.replyTo.senderRole === role ? "You" : peerName}
                                </Text>
                                <Text
                                    numberOfLines={1}
                                    style={[
                                        styles.replySnippet,
                                        isMine ? styles.textReplyMine : styles.textSlate600,
                                    ]}
                                >
                                    {replyBody || (replyImg ? "Photo" : "Message")}
                                </Text>
                            </View>
                        )}

                        {item.isDeleted ? (
                            <Text
                                style={[
                                    styles.deletedText,
                                    isMine ? styles.textReplyMine : styles.textMuted,
                                ]}
                            >
                                This message was deleted
                            </Text>
                        ) : (
                            <>
                                {imgSrc ? (
                                    <TouchableOpacity
                                        activeOpacity={0.92}
                                        onPress={() => setPreviewImageUri(imgSrc)}
                                    >
                                        <Image
                                            source={{ uri: imgSrc }}
                                            style={styles.chatImage}
                                            resizeMode="cover"
                                        />
                                    </TouchableOpacity>
                                ) : null}

                                {msgBody ? (
                                    <Text
                                        style={[
                                            styles.messageBody,
                                            isMine ? styles.textWhite : styles.textDark,
                                        ]}
                                    >
                                        {msgBody}
                                    </Text>
                                ) : null}
                            </>
                        )}

                        <View style={styles.metaRow}>
                            <Text
                                style={[
                                    styles.timeText,
                                    isMine ? styles.textReplyMine : styles.textMuted,
                                ]}
                            >
                                {formatMessageTime(item.createdAt)}
                            </Text>
                            {isMine && !item.isDeleted && (
                                <Text
                                    style={[
                                        styles.tickText,
                                        isSeen ? styles.tickSeen : styles.tickSent,
                                    ]}
                                >
                                    {isTemp ? "🕒" : "✓✓"}
                                </Text>
                            )}
                        </View>
                    </TouchableOpacity>
                </View>
            </>
        );
    };

    const renderLoadMoreHeader = () => {
        if (messages.length < INITIAL_CHAT_LIMIT && !hasMoreOlder && !loadingMore) {
            return null;
        }

        return (
            <View style={styles.loadMoreBar}>
                {loadingMore ? (
                    <View style={styles.loadMoreRow}>
                        <ActivityIndicator size="small" color="#2563eb" />
                        <Text style={styles.loadMoreText}>Loading older messages...</Text>
                    </View>
                ) : (
                    <TouchableOpacity
                        onPress={triggerLoadMoreMessages}
                        activeOpacity={0.8}
                        style={styles.loadMoreBtn}
                    >
                        <Text style={styles.loadMoreText}>
                            {hasMoreOlder
                                ? "Scroll up or tap to load earlier messages"
                                : "Scroll up to load earlier messages"}
                        </Text>
                    </TouchableOpacity>
                )}
            </View>
        );
    };

    const selectedImgUri = toNonEmptyString(selectedImage?.uri);
    const hasDraftContent =
        inputText.trim().length > 0 || selectedImgUri.length > 0;
    const headerInitial = toNonEmptyString(peerName, isParent ? "C" : "P")
        .slice(0, 1)
        .toUpperCase();

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 0}
        >
            {/* Unified Common Header */}
            {showHeader && (
                <View style={styles.header}>
                    <View style={styles.headerLeft}>
                        {showHeaderCloseBtn && (
                            <TouchableOpacity
                                onPress={handleHeaderClose}
                                style={styles.backBtn}
                                accessibilityLabel="Back or Close Chat"
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                                <Text style={styles.backBtnText}>←</Text>
                            </TouchableOpacity>
                        )}

                        <View style={styles.headerAvatar}>
                            <Text style={styles.headerAvatarText}>{headerInitial}</Text>
                        </View>

                        <View style={styles.headerTitleWrap}>
                            <Text style={styles.headerTitle} numberOfLines={1}>
                                {peerName}
                            </Text>
                            <View style={styles.statusRow}>
                                <View
                                    style={[
                                        styles.statusDot,
                                        peerTyping
                                            ? styles.dotTyping
                                            : !chatPolicy.isReplyAllowedNow
                                                ? styles.dotAlert
                                                : styles.dotActive,
                                    ]}
                                />
                                <Text
                                    numberOfLines={1}
                                    style={[
                                        styles.headerSubtitle,
                                        peerTyping
                                            ? styles.subtitleTyping
                                            : !chatPolicy.isReplyAllowedNow
                                                ? styles.subtitleAlert
                                                : styles.subtitleNormal,
                                    ]}
                                >
                                    {headerStatusText}
                                </Text>
                            </View>
                        </View>
                    </View>

                    {/* Parent gets Enable Reply switch; Settings is available in both Parent & Child */}
                    <View style={styles.headerActions}>
                        {isParent && (
                            <View style={styles.modePill}>
                                <Text style={styles.modeLabel}>Enable Reply</Text>
                                <Switch
                                    value={Boolean(chatPolicy.allowChildReply)}
                                    onValueChange={handleToggleChildReply}
                                    disabled={updatingPolicy}
                                    trackColor={{ false: "#cbd5e1", true: "#93c5fd" }}
                                    thumbColor={
                                        chatPolicy.allowChildReply ? "#2563eb" : "#f8fafc"
                                    }
                                />
                            </View>
                        )}

                        <TouchableOpacity
                            onPress={() => setSettingsVisible(true)}
                            style={styles.iconBtn}
                            accessibilityLabel="Chat Settings"
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        >
                            <Text style={styles.iconBtnText}>⚙️</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            )}

            {/* Messages List */}
            {loading ? (
                <View style={styles.centerLoader}>
                    <ActivityIndicator size="large" color="#2563eb" />
                </View>
            ) : (
                <View style={styles.listWrapper}>
                    <FlatList
                        ref={flatListRef}
                        data={messages}
                        keyExtractor={(item: ChildChatMessage, index: number) =>
                            toNonEmptyString(item?.id, `msg-${index}`)
                        }
                        renderItem={renderMessageItem}
                        ListHeaderComponent={renderLoadMoreHeader}
                        onScroll={handleListScroll}
                        scrollEventThrottle={100}
                        keyboardShouldPersistTaps="handled"
                        keyboardDismissMode="interactive"
                        contentContainerStyle={[
                            styles.listContent,
                            keyboardHeight > 0 ? styles.listContentKeyboardOpen : null,
                        ]}
                        onLayout={() => {
                            if (!initialScrollDoneRef.current && messages.length > 0) {
                                scrollToBottom(false);
                            } else if (keyboardHeight > 0 && !showScrollDown) {
                                scrollToBottom(true);
                            }
                        }}
                        onContentSizeChange={() => {
                            if (!loadingMore && !showScrollDown) {
                                scrollToBottom(initialScrollDoneRef.current && keyboardHeight > 0);
                            }
                        }}
                    />
                    {showScrollDown && (
                        <TouchableOpacity
                            onPress={() => scrollToBottom(true)}
                            style={styles.scrollDownBtn}
                            accessibilityLabel="Scroll to bottom"
                        >
                            <Text style={styles.scrollDownText}>↓</Text>
                        </TouchableOpacity>
                    )}
                </View>
            )}

            {/* Child Quick Replies */}
            {!isParent && canSend && quickReplies.length > 0 && (
                <View style={styles.quickReplyBar}>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={styles.quickReplyList}
                    >
                        {quickReplies.map((quickText) => (
                            <TouchableOpacity
                                key={quickText}
                                disabled={sending}
                                onPress={() =>
                                    dispatchMessage({
                                        text: quickText,
                                        image: null,
                                        messageType: "QUICK_REPLY",
                                    })
                                }
                                style={styles.quickChip}
                            >
                                <Text style={styles.quickChipText}>{quickText}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                </View>
            )}

            {/* Quote Reply Bar */}
            {replyTarget && (
                <View style={styles.attachmentBar}>
                    <View style={styles.flex1}>
                        <Text style={styles.replyingLabel}>
                            Replying to {replyTarget.senderRole === role ? "You" : peerName}
                        </Text>
                        <Text numberOfLines={1} style={styles.attachmentPreviewText}>
                            {toNonEmptyString(replyTarget.body) ||
                                (toNonEmptyString(replyTarget.imageUrl) ? "Photo" : "Message")}
                        </Text>
                    </View>
                    <TouchableOpacity onPress={() => setReplyTarget(null)}>
                        <Text style={styles.cancelText}>Cancel</Text>
                    </TouchableOpacity>
                </View>
            )}

            {/* Selected Image Preview */}
            {selectedImgUri ? (
                <View style={styles.attachmentBar}>
                    <View style={styles.rowGap}>
                        <Image
                            source={{ uri: selectedImgUri }}
                            style={styles.thumbPreview}
                        />
                        <Text style={styles.attachmentPreviewText}>Image attached</Text>
                    </View>
                    <TouchableOpacity onPress={() => setSelectedImage(null)}>
                        <Text style={styles.cancelText}>Remove</Text>
                    </TouchableOpacity>
                </View>
            ) : null}

            {/* Bottom Input Bar */}
            <View style={styles.inputBar}>
                <TouchableOpacity
                    onPress={handlePickPhoto}
                    disabled={!canSend || sending}
                    style={[styles.photoBtn, !canSend && styles.disabledBtn]}
                    accessibilityLabel="Attach Photo"
                >
                    <Text style={styles.photoBtnText}>📷</Text>
                </TouchableOpacity>

                <TextInput
                    value={inputText}
                    onChangeText={handleTextChange}
                    onFocus={() => setTimeout(() => scrollToBottom(true), 160)}
                    editable={canSend}
                    blurOnSubmit={false}
                    placeholder={
                        canSend ? `Aa` : "Replies disabled"
                    }
                    placeholderTextColor="#94a3b8"
                    multiline
                    style={[styles.textInput, !canSend && styles.disabledInput]}
                />

                <TouchableOpacity
                    onPress={() => dispatchMessage({})}
                    disabled={!canSend || sending || !hasDraftContent}
                    style={[
                        styles.sendBtn,
                        canSend && hasDraftContent
                            ? styles.sendBtnActive
                            : styles.sendBtnDisabled,
                    ]}
                    accessibilityLabel="Send Message"
                >
                    {sending ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                        <Text style={styles.sendBtnText}>➤</Text>
                    )}
                </TouchableOpacity>
            </View>

            {/* Chat Settings Modal (Parent & Child) */}
            <Modal
                visible={settingsVisible}
                transparent
                animationType="fade"
                onRequestClose={() => setSettingsVisible(false)}
            >
                <TouchableOpacity
                    activeOpacity={1}
                    onPress={() => setSettingsVisible(false)}
                    style={styles.modalBackdrop}
                >
                    <TouchableOpacity activeOpacity={1} style={styles.settingsCard}>
                        <Text style={styles.settingsTitle}>Chat Settings</Text>
                        <View style={styles.settingsRow}>
                            <View style={styles.flex1}>
                                <Text style={styles.settingsLabel}>Message Sound</Text>
                                <Text style={styles.settingsHint}>
                                    Turn sound on or off for incoming messages
                                </Text>
                            </View>
                            <Switch
                                value={Boolean(soundEnabled)}
                                onValueChange={handleToggleSound}
                                trackColor={{ false: "#cbd5e1", true: "#93c5fd" }}
                                thumbColor={soundEnabled ? "#2563eb" : "#f8fafc"}
                            />
                        </View>
                        <TouchableOpacity
                            onPress={() => setSettingsVisible(false)}
                            style={styles.settingsDoneBtn}
                        >
                            <Text style={styles.settingsDoneText}>Close</Text>
                        </TouchableOpacity>
                    </TouchableOpacity>
                </TouchableOpacity>
            </Modal>

            {/* Full-screen Image Preview Modal */}
            <Modal
                visible={Boolean(previewImageUri)}
                transparent
                animationType="fade"
                onRequestClose={() => setPreviewImageUri(null)}
            >
                <View style={styles.imagePreviewBackdrop}>
                    <TouchableOpacity
                        onPress={() => setPreviewImageUri(null)}
                        style={styles.imagePreviewClose}
                    >
                        <Text style={styles.imagePreviewCloseText}>Close</Text>
                    </TouchableOpacity>
                    {previewImageUri ? (
                        <Image
                            source={{ uri: previewImageUri }}
                            style={styles.imagePreviewFull}
                            resizeMode="contain"
                        />
                    ) : null}
                </View>
            </Modal>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: "#f1f5f9" },
    flex1: { flex: 1, paddingRight: 8 },
    rowGap: { flexDirection: "row", alignItems: "center", gap: 10 },

    // Unified Common Header
    header: {
        backgroundColor: "#ffffff",
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderBottomWidth: 1,
        borderBottomColor: "#e2e8f0",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        elevation: 2,
        shadowColor: "#0f172a",
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 3,
    },
    headerLeft: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        paddingRight: 8,
        gap: 8,
    },
    backBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: "#f1f5f9",
        alignItems: "center",
        justifyContent: "center",
    },
    backBtnText: {
        fontSize: 16,
        fontWeight: "700",
        color: "#0f172a",
    },
    headerAvatar: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: "#dbeafe",
        alignItems: "center",
        justifyContent: "center",
    },
    headerAvatarText: {
        fontSize: 14,
        fontWeight: "700",
        color: "#1d4ed8",
    },
    headerTitleWrap: { flex: 1 },
    headerTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
    statusRow: {
        flexDirection: "row",
        alignItems: "center",
        marginTop: 2,
        gap: 5,
    },
    statusDot: { width: 7, height: 7, borderRadius: 4 },
    dotActive: { backgroundColor: "#16a34a" },
    dotTyping: { backgroundColor: "#2563eb" },
    dotAlert: { backgroundColor: "#d97706" },
    headerSubtitle: { fontSize: 11, fontWeight: "500", flexShrink: 1 },
    subtitleNormal: { color: "#64748b" },
    subtitleTyping: { color: "#2563eb" },
    subtitleAlert: { color: "#b45309" },

    headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
    modePill: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: "#f8fafc",
        borderWidth: 1,
        borderColor: "#e2e8f0",
        borderRadius: 999,
        paddingLeft: 9,
        paddingRight: 3,
        paddingVertical: 1,
        gap: 4,
    },
    modeLabel: { fontSize: 11, fontWeight: "600", color: "#334155" },
    iconBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: "#f1f5f9",
        alignItems: "center",
        justifyContent: "center",
    },
    iconBtnText: { fontSize: 15 },

    // 30+ Messages Load More Bar
    loadMoreBar: {
        alignItems: "center",
        justifyContent: "center",
        marginBottom: 14,
    },
    loadMoreRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 999,
        backgroundColor: "#ffffff",
        borderWidth: 1,
        borderColor: "#e2e8f0",
    },
    loadMoreBtn: {
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 999,
        backgroundColor: "#eff6ff",
        borderWidth: 1,
        borderColor: "#bfdbfe",
    },
    loadMoreText: {
        fontSize: 12,
        fontWeight: "600",
        color: "#1d4ed8",
    },

    // Messages
    centerLoader: { flex: 1, alignItems: "center", justifyContent: "center" },
    listWrapper: { flex: 1, position: "relative" },
    listContent: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 20 },
    listContentKeyboardOpen: { paddingBottom: 28 },
    datePillWrap: { alignItems: "center", marginVertical: 10 },
    datePill: {
        backgroundColor: "#e2e8f0",
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderRadius: 999,
    },
    datePillText: { fontSize: 11, fontWeight: "600", color: "#475569" },
    scrollDownBtn: {
        position: "absolute",
        right: 14,
        bottom: 14,
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: "#ffffff",
        borderWidth: 1,
        borderColor: "#cbd5e1",
        alignItems: "center",
        justifyContent: "center",
        elevation: 3,
    },
    scrollDownText: { fontSize: 18, fontWeight: "700", color: "#2563eb" },
    messageRow: {
        marginBottom: 10,
        maxWidth: "82%",
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 6,
    },
    messageRowGrouped: { marginBottom: 3 },
    messageRowMine: { alignSelf: "flex-end" },
    messageRowPeer: { alignSelf: "flex-start" },
    avatarBadge: {
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: "#e2e8f0",
        alignItems: "center",
        justifyContent: "center",
        marginBottom: 2,
    },
    avatarSpacer: { width: 26 },
    avatarText: { fontSize: 11, fontWeight: "700", color: "#475569" },
    bubble: {
        borderRadius: 18,
        paddingHorizontal: 14,
        paddingVertical: 9,
        maxWidth: "100%",
    },
    bubbleMine: {
        backgroundColor: "#2563eb",
        borderBottomRightRadius: 4,
    },
    bubbleMineGrouped: { borderBottomRightRadius: 18 },
    bubblePeer: {
        backgroundColor: "#ffffff",
        borderWidth: 1,
        borderColor: "#e2e8f0",
        borderBottomLeftRadius: 4,
    },
    bubblePeerGrouped: { borderBottomLeftRadius: 18 },
    tickText: { fontSize: 11, fontWeight: "700" },
    tickSent: { color: "#bfdbfe" },
    tickSeen: { color: "#7dd3fc" },
    replyBox: {
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 6,
        marginBottom: 6,
    },
    replyBoxMine: {
        backgroundColor: "rgba(15, 23, 42, 0.16)",
        borderLeftWidth: 3,
        borderLeftColor: "#bfdbfe",
    },
    replyBoxPeer: {
        backgroundColor: "#f8fafc",
        borderLeftWidth: 3,
        borderLeftColor: "#2563eb",
    },
    replyAuthor: { fontSize: 11, fontWeight: "700" },
    replySnippet: { fontSize: 12, marginTop: 1 },
    deletedText: { fontStyle: "italic", fontSize: 12 },
    chatImage: {
        width: 216,
        height: 164,
        borderRadius: 12,
        marginBottom: 6,
        backgroundColor: "#e2e8f0",
    },
    messageBody: { fontSize: 14, lineHeight: 20 },
    metaRow: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        marginTop: 5,
        gap: 8,
    },
    deleteLink: {
        fontSize: 10,
        color: "#dbeafe",
        textDecorationLine: "underline",
    },
    timeText: { fontSize: 10 },
    textWhite: { color: "#ffffff" },
    textDark: { color: "#0f172a" },
    textReplyMine: { color: "#dbeafe" },
    textReplyPeer: { color: "#1d4ed8" },
    textSlate600: { color: "#475569" },
    textMuted: { color: "#94a3b8" },

    // Quick Replies & Attachments
    quickReplyBar: {
        backgroundColor: "#ffffff",
        borderTopWidth: 1,
        borderTopColor: "#e2e8f0",
        paddingVertical: 8,
    },
    quickReplyList: { paddingHorizontal: 12, gap: 8 },
    quickChip: {
        paddingHorizontal: 13,
        paddingVertical: 7,
        borderRadius: 999,
        backgroundColor: "#eff6ff",
        borderWidth: 1,
        borderColor: "#bfdbfe",
    },
    quickChipText: { fontSize: 12, fontWeight: "600", color: "#1d4ed8" },
    attachmentBar: {
        backgroundColor: "#ffffff",
        borderTopWidth: 1,
        borderTopColor: "#e2e8f0",
        paddingHorizontal: 14,
        paddingVertical: 8,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    replyingLabel: { fontSize: 11, fontWeight: "700", color: "#2563eb" },
    attachmentPreviewText: { fontSize: 12, color: "#475569" },
    cancelText: { fontSize: 12, fontWeight: "600", color: "#ef4444" },
    thumbPreview: {
        width: 44,
        height: 44,
        borderRadius: 8,
        backgroundColor: "#e2e8f0",
    },

    // Input Bar
    inputBar: {
        backgroundColor: "#ffffff",
        borderTopWidth: 1,
        borderTopColor: "#e2e8f0",
        paddingHorizontal: 12,
        paddingVertical: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
    },
    photoBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: "#f1f5f9",
        borderWidth: 1,
        borderColor: "#e2e8f0",
        alignItems: "center",
        justifyContent: "center",
    },
    disabledBtn: { opacity: 0.45 },
    photoBtnText: { fontSize: 17 },
    textInput: {
        flex: 1,
        backgroundColor: "#f1f5f9",
        borderWidth: 1,
        borderColor: "#e2e8f0",
        borderRadius: 22,
        paddingHorizontal: 15,
        paddingVertical: 8,
        fontSize: 15,
        color: "#0f172a",
        maxHeight: 112,
    },
    disabledInput: { backgroundColor: "#f1f5f9", color: "#94a3b8" },
    sendBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: "center",
        justifyContent: "center",
    },
    sendBtnActive: { backgroundColor: "#2563eb" },
    sendBtnDisabled: { backgroundColor: "#cbd5e1" },
    sendBtnText: { fontSize: 16, fontWeight: "700", color: "#ffffff" },

    // Modals
    modalBackdrop: {
        flex: 1,
        backgroundColor: "rgba(15, 23, 42, 0.45)",
        justifyContent: "center",
        paddingHorizontal: 24,
    },
    settingsCard: {
        backgroundColor: "#ffffff",
        borderRadius: 18,
        padding: 20,
        elevation: 6,
    },
    settingsTitle: {
        fontSize: 16,
        fontWeight: "700",
        color: "#0f172a",
        marginBottom: 14,
    },
    settingsRow: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingVertical: 8,
    },
    settingsLabel: { fontSize: 14, fontWeight: "600", color: "#0f172a" },
    settingsHint: { fontSize: 12, color: "#64748b", marginTop: 2 },
    settingsDoneBtn: {
        marginTop: 18,
        backgroundColor: "#2563eb",
        borderRadius: 12,
        paddingVertical: 11,
        alignItems: "center",
    },
    settingsDoneText: { fontSize: 14, fontWeight: "600", color: "#ffffff" },
    imagePreviewBackdrop: {
        flex: 1,
        backgroundColor: "rgba(0, 0, 0, 0.94)",
        justifyContent: "center",
        alignItems: "center",
    },
    imagePreviewClose: {
        position: "absolute",
        top: 44,
        right: 20,
        zIndex: 10,
        backgroundColor: "rgba(255, 255, 255, 0.2)",
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 20,
    },
    imagePreviewCloseText: {
        color: "#ffffff",
        fontSize: 13,
        fontWeight: "600",
    },
    imagePreviewFull: { width: "100%", height: "80%" },
});