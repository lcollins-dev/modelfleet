import { SetMetadata, CustomDecorator } from '@nestjs/common';

export const NO_AUTH_METADATA_KEY = 'no-auth';

export const NoAuth = (): CustomDecorator => SetMetadata(NO_AUTH_METADATA_KEY, true);
