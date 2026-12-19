import { Controller, Get } from '@nestjs/common';

import { NoAuth } from '@/api/v1/user/decorators/no-auth.decorator';
import { EntryPoint } from '@/entry-point/entry-point.decorator';

import { ApiEntryPointService } from '@/api/api-entry-point.service';

@NoAuth()
@EntryPoint(ApiEntryPointService)
@Controller('api/v1/availability')
export class AvailabilityController {
  @Get()
  getAvailability(): { available: boolean } {
    return {
      available: true,
    };
  }
}
