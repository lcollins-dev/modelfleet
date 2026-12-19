import { Module } from '@nestjs/common';

import { ApiEntryPointService } from './api/api-entry-point.service';
import { GatewayEntryPointService } from './gateway/gateway-entry-point.service';

import { ApiModule } from './api/api.module';
import { ConfigModule } from './config/config.module';
import { AgentModule } from './core/agent/agent.module';
import { ApiKeyModule } from './core/api-key/api-key.module';
import { DeploymentModule } from './core/deployment/deployment.module';
import { DownloadModule } from './core/download/download.module';
import { GpuModule } from './core/gpu/gpu.module';
import { InstanceModule } from './core/instance/instance.module';
import { ModelModule } from './core/model/model.module';
import { PresetModule } from './core/preset/preset.module';
import { SupervisorModule } from './core/supervisor/supervisor.module';
import { TelemetryModule } from './core/telemetry/telemetry.module';
import { DatabaseModule } from './database/database.module';
import { EmailModule } from './email/email.module';
import { EntryPointModule } from './entry-point/entry-point.module';
import { GatewayModule } from './gateway/gateway.module';
import { LoggerModule } from './logger/logger.module';
import { McpModule } from './mcp/mcp.module';
import { WebAppModule } from './web-app/web-app.module';

import { Listener } from './entry-point/entry-point';

@Module({
  imports: [
    ConfigModule,
    LoggerModule,
    DatabaseModule,
    EmailModule,
    ApiModule,
    GatewayModule,
    McpModule,
    EntryPointModule.forRoot({
      unrouted: {
        [Listener.MANAGEMENT]: ApiEntryPointService,
        [Listener.GATEWAY]: GatewayEntryPointService,
      },
    }),
    AgentModule,
    ApiKeyModule,
    GpuModule,
    ModelModule,
    PresetModule,
    DeploymentModule,
    InstanceModule,
    SupervisorModule,
    TelemetryModule,
    DownloadModule,
    WebAppModule,
  ],
})
export class AppModule {}
