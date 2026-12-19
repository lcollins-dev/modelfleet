import { EventType } from '@libs/dto';

/** A sign-in event names the person's email address in its message, which never leaves the server over MCP. */
const UNREADABLE_EVENT_TYPES = new Set([EventType.USER_SIGNED_IN, EventType.USER_SIGN_IN_FAILED]);

export const READABLE_EVENT_TYPES = Object.values(EventType).filter(type => !UNREADABLE_EVENT_TYPES.has(type));
