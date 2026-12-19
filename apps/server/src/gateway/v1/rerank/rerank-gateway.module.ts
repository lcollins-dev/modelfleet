import { Module } from '@nestjs/common';

import { RerankService } from './rerank.service';

import { RerankController } from './rerank.controller';

import { ProxyModule } from '../../proxy/proxy.module';

@Module({
  imports: [ProxyModule],
  providers: [RerankService],
  controllers: [RerankController],
})
export class RerankGatewayModule {}
