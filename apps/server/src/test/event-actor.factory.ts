import { EventPartyType } from '@libs/dto';

import { IEventActor } from '@/core/event/event.service';

import { TEST_API_KEY_ID } from './api-key.factory';

export const TEST_USER_ACTOR: IEventActor = { actorType: EventPartyType.USER, actorId: '7' };

export const TEST_API_KEY_ACTOR: IEventActor = { actorType: EventPartyType.API_KEY, actorId: `${TEST_API_KEY_ID}` };
