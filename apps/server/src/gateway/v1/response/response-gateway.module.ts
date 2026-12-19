import { Module } from '@nestjs/common';

import { ResponseService } from './response.service';

import { ResponseController } from './response.controller';

import { ProxyModule } from '../../proxy/proxy.module';

@Module({
  imports: [ProxyModule],
  providers: [ResponseService],
  controllers: [ResponseController],
})
export class ResponseGatewayModule {}
