import { ApiKeyType } from '@libs/dto';

const TYPE_LABELS: Record<ApiKeyType, string> = {
  [ApiKeyType.INFERENCE]: 'Inference',
  [ApiKeyType.FLEET_READ]: 'Agent read access',
  [ApiKeyType.FLEET_WRITE]: 'Agent write access',
};

export const formatApiKeyType = (type: ApiKeyType): string => TYPE_LABELS[type];
