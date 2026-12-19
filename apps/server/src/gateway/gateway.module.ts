import { Module } from '@nestjs/common';

import { GatewayEntryPointService } from './gateway-entry-point.service';
import { GatewayListenerService } from './gateway-listener.service';

import { GatewayAuthModule } from './auth/gateway-auth.module';
import { AudioGatewayModule } from './v1/audio/audio-gateway.module';
import { ChatGatewayModule } from './v1/chat/chat-gateway.module';
import { EmbeddingGatewayModule } from './v1/embedding/embedding-gateway.module';
import { ModelGatewayModule } from './v1/model/model-gateway.module';
import { RerankGatewayModule } from './v1/rerank/rerank-gateway.module';
import { ResponseGatewayModule } from './v1/response/response-gateway.module';

@Module({
  imports: [
    GatewayAuthModule,
    ModelGatewayModule,
    ChatGatewayModule,
    ResponseGatewayModule,
    EmbeddingGatewayModule,
    RerankGatewayModule,
    AudioGatewayModule,
  ],
  providers: [GatewayListenerService, GatewayEntryPointService],
})
export class GatewayModule {}
