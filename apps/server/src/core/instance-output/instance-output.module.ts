import { Module } from '@nestjs/common';

import { InstanceOutputService } from './instance-output.service';

import { AgentModule } from '../agent/agent.module';
import { EventModule } from '../event/event.module';

@Module({
  imports: [AgentModule, EventModule],
  providers: [InstanceOutputService],
  exports: [InstanceOutputService],
})
export class InstanceOutputModule {}
