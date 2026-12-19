import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { GetApiKey } from '../../auth/api-key.decorator';
import { EntryPoint } from '@/entry-point/entry-point.decorator';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { GatewayEntryPointService } from '../../gateway-entry-point.service';
import { RerankService } from './rerank.service';

import { GATEWAY_ROUTE_PREFIX } from '../../gateway-routes';

@EntryPoint(GatewayEntryPointService)
@Controller(`${GATEWAY_ROUTE_PREFIX}/rerank`)
export class RerankController {
  constructor(private readonly rerankService: RerankService) {}

  @Post()
  rerank(@Body() body: unknown, @GetApiKey() apiKey: ApiKey, @Res() response: Response): Promise<void> {
    return this.rerankService.rerank(body, apiKey, response);
  }
}
