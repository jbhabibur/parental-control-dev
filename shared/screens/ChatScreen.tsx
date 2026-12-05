import React, { useCallback, useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Image,
    KeyboardAvoidingView,
    NativeModules,
    Platform,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";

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
    name?: string;
    type?: string;
}

export interface ChatScreenProps {
    route?: {
        params?: {
            childDeviceId: string;
            role?: ChatSenderRole;
            peerName?: string;
            authToken?: string;
            apiBaseUrl?: string;
            quickReplies?: string[];
        };
    };
    navigation?: any;
    childDeviceId?: string;
    role?: ChatSenderRole;
    peerName?: string;
    authToken?: string;
    apiBaseUrl?: string;
    quickReplies?: string[];
    socket?: any;
    onPickImage?: () => Promise<PickedChatImage | null>;
}

// ==================== FETCH HELPER ====================

const DEFAULT_API_BASE_URL = "http://10.0.2.2:5000/api";

function resolveChatImageUri(rawUrl: string | null | undefined, apiBaseUrl: string): string | null {
    if (!rawUrl) return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    const serverOrigin = (apiBaseUrl || DEFAULT_API_BASE_URL)
        .replace(/\/+$/, "")
        .replace(/\/api$/i, "");
    const uploadsMatch = trimmed.match(/\/uploads\/chat\/.+$/i);
    if (uploadsMatch) {
        return `${serverOrigin}${uploadsMatch[0]}`;
    }
    if (trimmed.startsWith("/")) {
        return `${serverOrigin}${trimmed}`;
    }
    return trimmed;
}

const DEFAULT_CHILD_QUICK_REPLIES = [
    "I'm on my way",
    "At school",
    "Reached safely",
    "Call me please",
];

async function requestChatApi(
    baseUrl: string,
    path: string,
    options: {
        method?: "GET" | "POST" | "PATCH" | "DELETE";
        token?: string;
        body?: Record<string, any> | FormData;
    } = {},
) {
    const cleanBase = (baseUrl || DEFAULT_API_BASE_URL).replace(/\/+$/, "");
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const isFormData =
        typeof FormData !== "undefined" && options.body instanceof FormData;

    const headers: Record<string, string> = {
        Accept: "application/json",
    };

    if (!isFormData) {
        headers["Content-Type"] = "application/json";
    }

    if (options.token) {
        headers.Authorization = `Bearer ${options.token}`;
    }

    const response = await fetch(`${cleanBase}${cleanPath}`, {
        method: options.method || "GET",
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
        const err: any = new Error(
            data?.message || `Request failed with status ${response.status}`,
        );
        err.status = response.status;
        err.data = data;
        throw err;
    }

    return data;
}

// ==================== FULL SCREEN ====================

export default function ChatScreen(props: ChatScreenProps) {
    const childDeviceId =
        props.childDeviceId || props.route?.params?.childDeviceId || "";
    const role: ChatSenderRole =
        props.role || props.route?.params?.role || "PARENT";
    const isParent = role === "PARENT";
    const peerName =
        props.peerName ||
        props.route?.params?.peerName ||
        (isParent ? "Child Device" : "Parent");
    const authToken = props.authToken || props.route?.params?.authToken;
    const apiBaseUrl =
        props.apiBaseUrl || props.route?.params?.apiBaseUrl || DEFAULT_API_BASE_URL;
    const quickReplies =
        props.quickReplies ||
        props.route?.params?.quickReplies ||
        DEFAULT_CHILD_QUICK_REPLIES;

    const socket = props.socket || null;

    const [messages, setMessages] = useState<ChildChatMessage[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [sending, setSending] = useState<boolean>(false);
    const [updatingPolicy, setUpdatingPolicy] = useState<boolean>(false);

    const [inputText, setInputText] = useState<string>("");
    const [selectedImage, setSelectedImage] = useState<PickedChatImage | null>(null);
    const [replyTarget, setReplyTarget] = useState<ChildChatMessage | null>(null);
    const [peerTyping, setPeerTyping] = useState<boolean>(false);

    const [chatPolicy, setChatPolicy] = useState<ChatPolicyState>({
        allowChildReply: true,
        isReplyAllowedNow: true,
        replyDisabledUntil: null,
        replyDisabledReason: null,
    });

    const flatListRef = useRef<FlatList<ChildChatMessage>>(null);
    const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const canSend = isParent || chatPolicy.isReplyAllowedNow;

    const scrollToBottom = useCallback(() => {
        requestAnimationFrame(() => {
            flatListRef.current?.scrollToEnd({ animated: true });
        });
    }, []);

    const loadMessages = useCallback(async () => {
        if (!childDeviceId) {
            setLoading(false);
            return;
        }
        try {
            setLoading(true);
            const res = await requestChatApi(
                apiBaseUrl,
                `/chat/${childDeviceId}/messages?limit=50`,
                { method: "GET", token: authToken },
            );

            const fetchedMessages: ChildChatMessage[] = res?.data?.messages ?? [];
            const fetchedPolicy: ChatPolicyState = res?.data?.chatPolicy ?? {
                allowChildReply: true,
                isReplyAllowedNow: true,
                replyDisabledUntil: null,
                replyDisabledReason: null,
            };

            setMessages(fetchedMessages);
            setChatPolicy(fetchedPolicy);

            await requestChatApi(apiBaseUrl, `/chat/${childDeviceId}/read`, {
                method: "PATCH",
                token: authToken,
                body: { readerRole: role },
            }).catch(() => { });

            setTimeout(scrollToBottom, 120);
        } catch (err: any) {
            console.error("Failed to load chat:", err?.message);
        } finally {
            setLoading(false);
        }
    }, [childDeviceId, apiBaseUrl, authToken, role, scrollToBottom]);

    useEffect(() => {
        loadMessages();
    }, [loadMessages]);

    // Socket.IO Real-Time Listeners (scoped to childDeviceId)
    useEffect(() => {
        if (!socket || !childDeviceId) return;
        const oppositeRole: ChatSenderRole = isParent ? "CHILD" : "PARENT";

        const handleNewMessage = (payload: any) => {
            if (payload?.childDeviceId !== childDeviceId || !payload?.message) return;
            const incoming: ChildChatMessage = payload.message;

            setMessages((prev: ChildChatMessage[]) => {
                if (prev.some((m: ChildChatMessage) => m.id === incoming.id)) return prev;
                return [...prev, incoming];
            });

            if (incoming.senderRole === oppositeRole) {
                try {
                    NativeModules.ChatHelperModule?.playChatSound?.();
                } catch { }
                requestChatApi(apiBaseUrl, `/chat/${childDeviceId}/read`, {
                    method: "PATCH",
                    token: authToken,
                    body: { readerRole: role },
                }).catch(() => { });
            }
            setTimeout(scrollToBottom, 80);
        };

        const handlePolicyUpdated = (payload: any) => {
            if (payload?.childDeviceId !== childDeviceId) return;
            const allowedNow = Boolean(payload.isReplyAllowedNow);
            setChatPolicy({
                allowChildReply: Boolean(payload.allowChildReply),
                isReplyAllowedNow: allowedNow,
                replyDisabledUntil: payload.replyDisabledUntil || null,
                replyDisabledReason: payload.replyDisabledReason || null,
            });

            if (!isParent && !allowedNow) {
                setSelectedImage(null);
                setReplyTarget(null);
            }
        };

        const handleRulesUpdated = (payload: any) => {
            if (
                payload?.deviceId !== childDeviceId &&
                payload?.childDeviceId !== childDeviceId
            ) {
                return;
            }
            if (typeof payload?.isReplyAllowedNow === "boolean") {
                setChatPolicy((prev: ChatPolicyState) => ({
                    ...prev,
                    allowChildReply:
                        typeof payload.allowChildReply === "boolean"
                            ? payload.allowChildReply
                            : prev.allowChildReply,
                    isReplyAllowedNow: payload.isReplyAllowedNow,
                    replyDisabledUntil: payload.replyDisabledUntil ?? prev.replyDisabledUntil,
                    replyDisabledReason:
                        payload.replyDisabledReason ?? prev.replyDisabledReason,
                }));
            }
        };

        const handleMessagesRead = (payload: any) => {
            if (payload?.childDeviceId !== childDeviceId) return;
            if (payload?.readerRole !== oppositeRole) return;
            const readAt = payload.readAt || new Date().toISOString();

            setMessages((prev: ChildChatMessage[]) =>
                prev.map((m: ChildChatMessage) =>
                    m.senderRole === role && !m.readAt ? { ...m, readAt } : m,
                ),
            );
        };

        const handleMessageDeleted = (payload: any) => {
            if (payload?.childDeviceId !== childDeviceId || !payload?.messageId) return;
            setMessages((prev: ChildChatMessage[]) =>
                prev.map((m: ChildChatMessage) =>
                    m.id === payload.messageId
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
            if (payload?.childDeviceId !== childDeviceId) return;
            if (payload?.senderRole === oppositeRole) {
                setPeerTyping(Boolean(payload.isTyping));
            }
        };

        socket.on("chat:new_message", handleNewMessage);
        socket.on("chat:reply_policy_updated", handlePolicyUpdated);
        socket.on("child:rules_updated", handleRulesUpdated);
        socket.on("chat:messages_read", handleMessagesRead);
        socket.on("chat:message_deleted", handleMessageDeleted);
        socket.on("chat:typing", handleTyping);

        return () => {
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
    ]);

    const emitTyping = (isTyping: boolean) => {
        if (!socket || !canSend) return;
        socket.emit(
            "chat:typing",
            isParent ? { deviceId: childDeviceId, isTyping } : { isTyping },
        );
    };

    const handleTextChange = (text: string) => {
        if (!canSend) return;
        setInputText(text);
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
            Alert.alert(
                "Replies Disabled",
                chatPolicy.replyDisabledReason ||
                "Parent has disabled replies from this device.",
            );
            return;
        }
        let picked: PickedChatImage | null = null;
        if (props.onPickImage) {
            picked = await props.onPickImage();
        } else if (NativeModules.ChatHelperModule?.pickImage) {
            try {
                picked = await NativeModules.ChatHelperModule.pickImage();
            } catch (err: any) {
                Alert.alert("Image Picker", err?.message || "Could not pick image.");
                return;
            }
        } else {
            Alert.alert(
                "Image Picker",
                "Image picker is not available on this device.",
            );
            return;
        }
        if (picked?.uri) {
            setSelectedImage(picked);
        }
    };

    const dispatchMessage = async (params: {
        text?: string;
        image?: PickedChatImage | null;
        messageType?: ChatMessageType;
    }) => {
        if (!childDeviceId || sending) return;
        if (!canSend) {
            Alert.alert(
                "Replies Disabled",
                chatPolicy.replyDisabledReason ||
                "Parent has disabled replies from this device.",
            );
            return;
        }

        const trimmedBody = (params.text ?? inputText).trim();
        const imgToSend = params.image !== undefined ? params.image : selectedImage;
        if (!trimmedBody && !imgToSend?.uri) return;

        try {
            setSending(true);
            emitTyping(false);

            let res: any;

            if (imgToSend?.uri) {
                const formData = new FormData();
                formData.append("senderRole", role);
                if (trimmedBody) {
                    formData.append("body", trimmedBody);
                    formData.append("messageType", params.messageType || "TEXT_AND_IMAGE");
                } else {
                    formData.append("messageType", params.messageType || "IMAGE");
                }
                if (replyTarget?.id) {
                    formData.append("replyToId", replyTarget.id);
                }

                const normalizedUri =
                    imgToSend.uri.startsWith("file://") ||
                        imgToSend.uri.startsWith("content://")
                        ? imgToSend.uri
                        : `file://${imgToSend.uri}`;

                formData.append("image", {
                    uri: normalizedUri,
                    name: imgToSend.name || `${role.toLowerCase()}_chat_${Date.now()}.jpg`,
                    type: imgToSend.type || "image/jpeg",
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
                            messageType: params.messageType || "TEXT",
                            body: trimmedBody,
                            replyToId: replyTarget?.id || undefined,
                        },
                    },
                );
            }

            const created: ChildChatMessage | undefined = res?.data;
            if (created?.id) {
                setMessages((prev: ChildChatMessage[]) =>
                    prev.some((m: ChildChatMessage) => m.id === created.id) ? prev : [...prev, created],
                );
            }

            if (params.text === undefined) {
                setInputText("");
            }
            if (params.image === undefined) {
                setSelectedImage(null);
            }
            setReplyTarget(null);
            setTimeout(scrollToBottom, 80);
        } catch (err: any) {
            Alert.alert(
                "Error",
                err?.data?.message || err?.message || "Failed to send message",
            );
        } finally {
            setSending(false);
        }
    };

    const handleToggleChildReply = async (nextAllowReply: boolean) => {
        if (!isParent || !childDeviceId || updatingPolicy) return;
        try {
            setUpdatingPolicy(true);
            const res = await requestChatApi(
                apiBaseUrl,
                `/chat/${childDeviceId}/reply-policy`,
                {
                    method: "PATCH",
                    token: authToken,
                    body: {
                        allowChildReply: nextAllowReply,
                        replyDisabledReason: nextAllowReply
                            ? undefined
                            : "Replies are currently turned off by parent.",
                    },
                },
            );
            if (res?.data) {
                setChatPolicy(res.data);
            }
        } catch (err: any) {
            Alert.alert(
                "Error",
                err?.data?.message || err?.message || "Failed to update child reply setting",
            );
        } finally {
            setUpdatingPolicy(false);
        }
    };

    const handleDeleteMessage = (item: ChildChatMessage) => {
        if (item.isDeleted) return;
        Alert.alert("Delete Message", "Delete this message?", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Delete",
                style: "destructive",
                onPress: async () => {
                    try {
                        await requestChatApi(
                            apiBaseUrl,
                            `/chat/${childDeviceId}/messages/${item.id}`,
                            { method: "DELETE", token: authToken },
                        );
                        setMessages((prev: ChildChatMessage[]) =>
                            prev.map((m: ChildChatMessage) =>
                                m.id === item.id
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
                        Alert.alert("Error", err?.message || "Could not delete message");
                    }
                },
            },
        ]);
    };

    const renderMessageItem = ({ item }: { item: ChildChatMessage }) => {
        const isMine = item.senderRole === role;
        const imgSrc = resolveChatImageUri(item.imageUrl || item.thumbnailUrl, apiBaseUrl);

        return (
            <TouchableOpacity
                activeOpacity={0.85}
                onLongPress={() => {
                    if (!item.isDeleted && canSend) {
                        setReplyTarget(item);
                    }
                }}
                style={[
                    styles.messageRow,
                    isMine ? styles.messageRowMine : styles.messageRowPeer,
                ]}
            >
                <View
                    style={[
                        styles.bubble,
                        isMine ? styles.bubbleMine : styles.bubblePeer,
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
                                    isMine ? styles.textLight : styles.textSlate600,
                                ]}
                            >
                                {item.replyTo.senderRole === role ? "You" : peerName}
                            </Text>
                            <Text
                                numberOfLines={1}
                                style={[
                                    styles.replySnippet,
                                    isMine ? styles.textLight : styles.textSlate600,
                                ]}
                            >
                                {item.replyTo.body ||
                                    (item.replyTo.imageUrl ? "Photo" : "Message")}
                            </Text>
                        </View>
                    )}

                    {item.isDeleted ? (
                        <Text
                            style={[
                                styles.deletedText,
                                isMine ? styles.textLight : styles.textMuted,
                            ]}
                        >
                            This message was deleted
                        </Text>
                    ) : (
                        <>
                            {imgSrc ? (
                                <Image
                                    source={{ uri: imgSrc }}
                                    style={styles.chatImage}
                                    resizeMode="cover"
                                />
                            ) : null}

                            {item.body ? (
                                <Text
                                    style={[
                                        styles.messageBody,
                                        isMine ? styles.textWhite : styles.textDark,
                                    ]}
                                >
                                    {item.body}
                                </Text>
                            ) : null}
                        </>
                    )}

                    <View style={styles.metaRow}>
                        {isMine && !item.isDeleted && (
                            <TouchableOpacity onPress={() => handleDeleteMessage(item)}>
                                <Text style={styles.deleteLink}>Delete</Text>
                            </TouchableOpacity>
                        )}
                        <Text
                            style={[
                                styles.timeText,
                                isMine ? styles.textLight : styles.textMuted,
                            ]}
                        >
                            {new Date(item.createdAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                            })}
                            {isMine && !item.isDeleted
                                ? item.readAt
                                    ? " · Seen"
                                    : " · Sent"
                                : ""}
                        </Text>
                    </View>
                </View>
            </TouchableOpacity>
        );
    };

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
            {/* Header */}
            <View style={styles.header}>
                <View style={styles.headerTitleWrap}>
                    <Text style={styles.headerTitle} numberOfLines={1}>
                        {peerName}
                    </Text>
                    <Text style={styles.headerSubtitle}>
                        {peerTyping
                            ? `${peerName} is typing...`
                            : chatPolicy.isReplyAllowedNow
                                ? "Child reply: Enabled"
                                : "Child reply: Disabled"}
                    </Text>
                </View>

                {isParent && (
                    <View style={styles.switchWrap}>
                        <Text style={styles.switchLabel}>
                            {chatPolicy.allowChildReply ? "Allow Reply" : "Alert Only"}
                        </Text>
                        <Switch
                            value={chatPolicy.allowChildReply}
                            onValueChange={handleToggleChildReply}
                            disabled={updatingPolicy}
                        />
                    </View>
                )}
            </View>

            {/* Alert-Only Mode Banner for Parent */}
            {isParent && !chatPolicy.allowChildReply && (
                <View style={styles.banner}>
                    <Text style={styles.bannerText}>
                        Alert-Only Mode: Child reply is OFF. You can still send alert messages & photos.
                    </Text>
                </View>
            )}

            {/* Disabled Banner for Child */}
            {!isParent && !chatPolicy.isReplyAllowedNow && (
                <View style={styles.banner}>
                    <Text style={styles.bannerText}>
                        {chatPolicy.replyDisabledReason ||
                            "Replies are currently turned off by parent (Alert only)."}
                    </Text>
                </View>
            )}

            {/* Messages List */}
            {loading ? (
                <View style={styles.centerLoader}>
                    <ActivityIndicator size="large" color="#2563eb" />
                </View>
            ) : (
                <FlatList
                    ref={flatListRef}
                    data={messages}
                    keyExtractor={(item: ChildChatMessage) => item.id}
                    renderItem={renderMessageItem}
                    contentContainerStyle={styles.listContent}
                    onContentSizeChange={scrollToBottom}
                />
            )}

            {/* Child Quick Replies */}
            {!isParent && canSend && quickReplies.length > 0 && (
                <View style={styles.quickReplyBar}>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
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
                            {replyTarget.body ||
                                (replyTarget.imageUrl ? "Photo" : "Message")}
                        </Text>
                    </View>
                    <TouchableOpacity onPress={() => setReplyTarget(null)}>
                        <Text style={styles.cancelText}>Cancel</Text>
                    </TouchableOpacity>
                </View>
            )}

            {/* Selected Image Preview */}
            {selectedImage?.uri && (
                <View style={styles.attachmentBar}>
                    <View style={styles.rowGap}>
                        <Image
                            source={{ uri: selectedImage.uri }}
                            style={styles.thumbPreview}
                        />
                        <Text style={styles.attachmentPreviewText}>Image attached</Text>
                    </View>
                    <TouchableOpacity onPress={() => setSelectedImage(null)}>
                        <Text style={styles.cancelText}>Remove</Text>
                    </TouchableOpacity>
                </View>
            )}

            {/* Bottom Input Bar */}
            <View style={styles.inputBar}>
                <TouchableOpacity
                    onPress={handlePickPhoto}
                    disabled={!canSend || sending}
                    style={[styles.photoBtn, !canSend && styles.disabledBtn]}
                >
                    <Text style={styles.photoBtnText}>Photo</Text>
                </TouchableOpacity>

                <TextInput
                    value={inputText}
                    onChangeText={handleTextChange}
                    editable={canSend && !sending}
                    placeholder={
                        canSend ? `Message ${peerName}...` : "Replies disabled by parent"
                    }
                    placeholderTextColor="#94a3b8"
                    multiline
                    style={styles.textInput}
                />

                <TouchableOpacity
                    onPress={() => dispatchMessage({})}
                    disabled={!canSend || sending}
                    style={[
                        styles.sendBtn,
                        canSend ? styles.sendBtnActive : styles.sendBtnDisabled,
                    ]}
                >
                    {sending ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                        <Text style={styles.sendBtnText}>Send</Text>
                    )}
                </TouchableOpacity>
            </View>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: "#f8fafc" },
    flex1: { flex: 1, paddingRight: 8 },
    rowGap: { flexDirection: "row", alignItems: "center", gap: 10 },
    header: {
        backgroundColor: "#ffffff",
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: "#e2e8f0",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    headerTitleWrap: { flex: 1, paddingRight: 8 },
    headerTitle: { fontSize: 16, fontWeight: "700", color: "#0f172a" },
    headerSubtitle: { fontSize: 12, color: "#64748b", marginTop: 2 },
    switchWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
    switchLabel: { fontSize: 12, fontWeight: "500", color: "#334155" },
    banner: {
        backgroundColor: "#fffbeb",
        borderBottomWidth: 1,
        borderBottomColor: "#fde68a",
        paddingHorizontal: 16,
        paddingVertical: 8,
    },
    bannerText: { fontSize: 12, fontWeight: "500", color: "#92400e" },
    centerLoader: { flex: 1, alignItems: "center", justifyContent: "center" },
    listContent: { padding: 16, paddingBottom: 24 },
    messageRow: { marginBottom: 12, maxWidth: "80%" },
    messageRowMine: { alignSelf: "flex-end" },
    messageRowPeer: { alignSelf: "flex-start" },
    bubble: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
    bubbleMine: { backgroundColor: "#2563eb" },
    bubblePeer: {
        backgroundColor: "#ffffff",
        borderWidth: 1,
        borderColor: "#e2e8f0",
    },
    replyBox: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 6 },
    replyBoxMine: { backgroundColor: "rgba(29, 78, 216, 0.85)" },
    replyBoxPeer: { backgroundColor: "#f1f5f9" },
    replyAuthor: { fontSize: 11, fontWeight: "600" },
    replySnippet: { fontSize: 12, marginTop: 2 },
    deletedText: { fontStyle: "italic", fontSize: 12 },
    chatImage: {
        width: 208,
        height: 160,
        borderRadius: 12,
        marginBottom: 6,
        backgroundColor: "#e2e8f0",
    },
    messageBody: { fontSize: 14, lineHeight: 20 },
    metaRow: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        marginTop: 4,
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
    textLight: { color: "#dbeafe" },
    textSlate600: { color: "#475569" },
    textMuted: { color: "#94a3b8" },
    quickReplyBar: {
        backgroundColor: "#ffffff",
        borderTopWidth: 1,
        borderTopColor: "#f1f5f9",
        paddingVertical: 8,
    },
    quickReplyList: { paddingHorizontal: 12, gap: 8 },
    quickChip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        backgroundColor: "#f1f5f9",
        borderWidth: 1,
        borderColor: "#e2e8f0",
    },
    quickChipText: { fontSize: 12, fontWeight: "500", color: "#334155" },
    attachmentBar: {
        backgroundColor: "#f1f5f9",
        borderTopWidth: 1,
        borderTopColor: "#e2e8f0",
        paddingHorizontal: 16,
        paddingVertical: 8,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    replyingLabel: { fontSize: 11, fontWeight: "700", color: "#2563eb" },
    attachmentPreviewText: { fontSize: 12, color: "#475569" },
    cancelText: { fontSize: 12, fontWeight: "600", color: "#ef4444" },
    thumbPreview: {
        width: 48,
        height: 48,
        borderRadius: 8,
        backgroundColor: "#e2e8f0",
    },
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
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 12,
        backgroundColor: "#f1f5f9",
    },
    disabledBtn: { opacity: 0.5 },
    photoBtnText: { fontSize: 12, fontWeight: "600", color: "#334155" },
    textInput: {
        flex: 1,
        backgroundColor: "#f1f5f9",
        borderRadius: 20,
        paddingHorizontal: 14,
        paddingVertical: 8,
        fontSize: 14,
        color: "#0f172a",
        maxHeight: 112,
    },
    sendBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12 },
    sendBtnActive: { backgroundColor: "#2563eb" },
    sendBtnDisabled: { backgroundColor: "#cbd5e1" },
    sendBtnText: { fontSize: 12, fontWeight: "700", color: "#ffffff" },
});