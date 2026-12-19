import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { GetApiKey } from '../../auth/api-key.decorator';
import { EntryPoint } from '@/entry-point/entry-point.decorator';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { GatewayEntryPointService } from '../../gateway-entry-point.service';
import { ResponseService } from './response.service';

import { GATEWAY_ROUTE_PREFIX } from '../../gateway-routes';

@EntryPoint(GatewayEntryPointService)
@Controller(`${GATEWAY_ROUTE_PREFIX}/responses`)
export class ResponseController {
  constructor(private readonly responseService: ResponseService) {}

  @Post()
  respond(@Body() body: unknown, @GetApiKey() apiKey: ApiKey, @Res() response: Response): Promise<void> {
    return this.responseService.respond(body, apiKey, response);
  }
}
