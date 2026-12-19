import { Module } from '@nestjs/common';

import { InstanceAdminService } from './instance-admin.service';
import { InstanceOutputAdminService } from './instance-output-admin.service';

import { DeploymentInstanceAdminController } from './deployment-instance-admin.controller';
import { InstanceAdminController } from './instance-admin.controller';
import { NodeInstanceAdminController } from './node-instance-admin.controller';

import { DeploymentModule } from '@/core/deployment/deployment.module';
import { GpuModule } from '@/core/gpu/gpu.module';
import { InstanceOutputModule } from '@/core/instance-output/instance-output.module';
import { InstanceModule } from '@/core/instance/instance.module';
import { NodeModule } from '@/core/node/node.module';
import { SupervisorModule } from '@/core/supervisor/supervisor.module';
import { TelemetryModule } from '@/core/telemetry/telemetry.module';

@Module({
  imports: [
    DeploymentModule,
    GpuModule,
    InstanceModule,
    InstanceOutputModule,
    NodeModule,
    SupervisorModule,
    TelemetryModule,
  ],
  providers: [InstanceAdminService, InstanceOutputAdminService],
  controllers: [DeploymentInstanceAdminController, InstanceAdminController, NodeInstanceAdminController],
})
export class InstanceApiModule {}
