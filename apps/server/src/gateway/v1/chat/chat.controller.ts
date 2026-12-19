import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { GetApiKey } from '../../auth/api-key.decorator';
import { EntryPoint } from '@/entry-point/entry-point.decorator';

import { ApiKey } from '@/core/api-key/entities/api-key.entity';

import { GatewayEntryPointService } from '../../gateway-entry-point.service';
import { ChatService } from './chat.service';

import { GATEWAY_ROUTE_PREFIX } from '../../gateway-routes';

@EntryPoint(GatewayEntryPointService)
@Controller(`${GATEWAY_ROUTE_PREFIX}/chat`)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post('completions')
  complete(@Body() body: unknown, @GetApiKey() apiKey: ApiKey, @Res() response: Response): Promise<void> {
    return this.chatService.complete(body, apiKey, response);
  }
}
