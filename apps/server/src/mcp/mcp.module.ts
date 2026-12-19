import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';

import { McpEntryPointService } from './mcp-entry-point.service';
import { McpServerService } from './mcp-server.service';
import { WriteThrottleService } from './throttle/write-throttle.service';
import { ActivityReadService } from './tools/activity/activity-read.service';
import { ActivityToolsService } from './tools/activity/activity-tools.service';
import { DeploymentReadService } from './tools/deployment/deployment-read.service';
import { DeploymentStateService } from './tools/deployment/deployment-state.service';
import { DeploymentToolsService } from './tools/deployment/deployment-tools.service';
import { DeploymentWriteToolsService } from './tools/deployment/write/deployment-write-tools.service';
import { DeploymentWriteService } from './tools/deployment/write/deployment-write.service';
import { FleetReadService } from './tools/fleet/fleet-read.service';
import { FleetToolsService } from './tools/fleet/fleet-tools.service';
import { InstanceOutputReadService } from './tools/instance/instance-output-read.service';
import { InstanceReadService } from './tools/instance/instance-read.service';
import { InstanceToolsService } from './tools/instance/instance-tools.service';
import { ModelReadService } from './tools/model/model-read.service';
import { ModelToolsService } from './tools/model/model-tools.service';
import { PresetWriteToolsService } from './tools/model/write/preset-write-tools.service';
import { PresetWriteService } from './tools/model/write/preset-write.service';
import { NodeReadService } from './tools/node/node-read.service';
import { NodeToolsService } from './tools/node/node-tools.service';

import { McpController } from './mcp.controller';

import { McpAuthModule } from './auth/mcp-auth.module';
import { ApiKeyModule } from '@/core/api-key/api-key.module';
import { DeploymentModule } from '@/core/deployment/deployment.module';
import { DownloadModule } from '@/core/download/download.module';
import { EventModule } from '@/core/event/event.module';
import { GpuModule } from '@/core/gpu/gpu.module';
import { InstanceOutputModule } from '@/core/instance-output/instance-output.module';
import { InstanceModule } from '@/core/instance/instance.module';
import { LedgerModule } from '@/core/ledger/ledger.module';
import { ModelModule } from '@/core/model/model.module';
import { NodeModule } from '@/core/node/node.module';
import { PresetModule } from '@/core/preset/preset.module';
import { SupervisorModule } from '@/core/supervisor/supervisor.module';
import { TelemetryModule } from '@/core/telemetry/telemetry.module';
import { UserModule } from '@/core/user/user.module';

import { McpFormat } from './common/mcp-format';
import { ConfigurationRedactor } from './redaction/configuration-redactor';
import { OutputScrubber } from './redaction/output-scrubber';

@Module({
  imports: [
    DiscoveryModule,
    McpAuthModule,
    ApiKeyModule,
    DeploymentModule,
    DownloadModule,
    EventModule,
    GpuModule,
    InstanceModule,
    InstanceOutputModule,
    LedgerModule,
    ModelModule,
    NodeModule,
    PresetModule,
    SupervisorModule,
    TelemetryModule,
    UserModule,
  ],
  providers: [
    McpEntryPointService,
    McpServerService,
    McpFormat,
    ConfigurationRedactor,
    OutputScrubber,
    DeploymentStateService,
    InstanceReadService,
    InstanceOutputReadService,
    WriteThrottleService,
    NodeReadService,
    FleetReadService,
    DeploymentReadService,
    ModelReadService,
    ActivityReadService,
    FleetToolsService,
    NodeToolsService,
    DeploymentToolsService,
    InstanceToolsService,
    ModelToolsService,
    ActivityToolsService,
    DeploymentWriteService,
    PresetWriteService,
    DeploymentWriteToolsService,
    PresetWriteToolsService,
  ],
  controllers: [McpController],
})
export class McpModule {}
