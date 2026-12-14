// Kleinanzeigen Gateway Messaging API types

export interface Conversation {
  id: string;
  role: 'Seller' | 'Buyer';
  buyerName: string;
  sellerName: string;
  buyerInitials: string;
  sellerInitials: string;
  userIdBuyer: number;
  userIdSeller: number;
  adId: string;
  adTitle: string | null;
  adStatus: 'ACTIVE' | 'DELETED';
  adImage: string | null;
  adPriceType: 'NEGOTIABLE' | 'FIXED' | 'GIVE_AWAY' | 'NOT_APPLICABLE';
  adL1CategoryId: string;
  adL2CategoryId: string;
  adType: 'OFFER' | 'WANTED';
  adDetailsAvailable: boolean;
  unread: boolean;
  unreadMessagesCount: number;
  textShortTrimmed: string;
  boundness: 'INBOUND' | 'OUTBOUND';
  receivedDate: string;
  ratingPossible: boolean;
  userActionRequired: boolean;
  flaggingEnabled: boolean;
}

/** When buyers write: raw last-message times, as far as the session reached (see /api/messages/activity). */
export interface BuyerActivityData {
  state: 'ok' | 'waiting' | 'unavailable';
  receivedDates: string[];
  total: number;
  capped: boolean;
  fetchedAt: string;
}

/** The account's Kleinanzeigen profile for the account card (see /api/messages/profile-summary). */
export interface KaProfileData {
  totalAds?: number;
  onlineAds?: number;
  memberSince?: string;
  followers?: number;
  replySpeed?: string;
  badges: { name: string; level: number; value?: string }[];
  ratingBadge?: string;
  averageRating?: number;
  ratingCount?: number;
  fetchedAt: string;
}

export interface Message {
  messageId: string;
  textShort: string;
  boundness: 'INBOUND' | 'OUTBOUND';
  type: 'MESSAGE' | 'INTERACTION_RATING';
  receivedDate: string;
  attachments: unknown[];
  title?: string;
  submissionEnabled?: boolean;
  alreadyGiven?: boolean;
}

export interface ConversationDetail extends Conversation {
  messages: Message[];
  adPriceInEuroCent: number;
  linksEnabled: boolean;
  attachmentsEnabled: boolean;
  paymentPossible: boolean;
  buyNowPossible: boolean;
  buyerRegistrationDate: string;
  sellerRegistrationDate: string;
  numUnread: number;
}

export interface ConversationsResponse {
  numUnread: number;
  numUnreadMessages: number;
  lastModified: string;
  conversations: Conversation[];
  _meta: {
    numFound: number;
    pageNum: number;
    pageSize: number;
    numUnread: number;
    numUnreadMessages: number;
    attachmentsEnabled: boolean;
  };
}

// ─── Auto-responder status and protection ───────────────────────────────────

/** Responder protection settings; `null` limits mean unlimited. */
export interface ResponderProtection {
  autoRelogin: boolean;
  maxLoginsPerDay: number;
  maxRepliesPerHour: number | null;
  maxRepliesPerConversation: number | null;
}

/** needs_login: no valid session and automatic login off; daily_limit: automatic login cap reached; login_failed: automatic login failed (cooldown); mfa: code required. */
export type PauseReason = 'needs_login' | 'daily_limit' | 'login_failed' | 'mfa';

export interface ResponderPauseInfo {
  reason: PauseReason;
  since: number;
  message: string;
  nextAttemptAt?: number;
}

export interface ResponderBackoffInfo {
  kind: 'transient' | 'rate_limit';
  consecutiveErrors: number;
  lastError: string;
  nextPollAt: number;
}

export interface PendingReplySummary {
  conversationId: string;
  buyerName: string;
  adTitle: string | null;
  suggestedReply: string;
  status: string;
  createdAt: number;
  /** Set when a send limit turned an automatic reply into a suggestion. */
  limitReason?: 'hourly' | 'conversation';
}

export interface ResponderStatus {
  mode: 'auto' | 'review' | 'off' | 'out_of_office';
  running: boolean;
  lastPoll: number;
  sentCount: number;
  oooSentCount: number;
  pendingCount: number;
  pendingReplies: PendingReplySummary[];
  protection: ResponderProtection;
  pause: ResponderPauseInfo | null;
  backoff: ResponderBackoffInfo | null;
  hourly: { sent: number; limit: number | null; resetAt: number | null };
}
