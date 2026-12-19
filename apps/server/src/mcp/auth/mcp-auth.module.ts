import { Module } from '@nestjs/common';

import { McpKeyGuard } from './mcp-key.guard';

import { ApiKeyModule } from '@/core/api-key/api-key.module';

@Module({
  imports: [ApiKeyModule],
  providers: [McpKeyGuard],
  exports: [McpKeyGuard],
})
export class McpAuthModule {}
