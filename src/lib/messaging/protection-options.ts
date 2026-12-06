// Client-safe responder protection constants (no Node imports): used by the settings form and the server.
import type { ResponderProtection } from '@/types/message';

export const LOGINS_PER_DAY_CHOICES = [1, 2, 3, 5] as const;
export const REPLIES_PER_HOUR_CHOICES = [10, 20, 30, 50, 100] as const;
export const REPLIES_PER_CONVERSATION_CHOICES = [5, 8, 10, 15, 20, 50] as const;

export const PROTECTION_DEFAULTS: ResponderProtection = {
  autoRelogin: false,
  maxLoginsPerDay: 3,
  maxRepliesPerHour: 30,
  maxRepliesPerConversation: 10,
};

// Rules files written before this setting existed keep their behaviour (unlimited replies,
// automatic re-login); only the endless login loop is capped.
export const LEGACY_PROTECTION: ResponderProtection = {
  autoRelogin: true,
  maxLoginsPerDay: 3,
  maxRepliesPerHour: null,
  maxRepliesPerConversation: null,
};
