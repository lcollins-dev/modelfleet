import { Provider } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { vi } from 'vitest';

import { BackendId } from '@libs/backends';
import { NodeState } from '@libs/dto';

import { ConfigService } from '@/config/config.service';
import { DeploymentService } from '@/core/deployment/deployment.service';
import { GpuService } from '@/core/gpu/gpu.service';
import { InstanceService } from '@/core/instance/instance.service';
import { NodeStateService } from '@/core/node/node-state.service';
import { NodeService } from '@/core/node/node.service';
import { TelemetryService } from '@/core/telemetry/telemetry.service';
import { DeploymentStateService } from '@/mcp/tools/deployment/deployment-state.service';
import { InstanceReadService } from '@/mcp/tools/instance/instance-read.service';

import { McpFormat } from '@/mcp/common/mcp-format';
import { ConfigurationRedactor } from '@/mcp/redaction/configuration-redactor';
import { OutputScrubber } from '@/mcp/redaction/output-scrubber';

export class McpReadMocks {
  readonly configService: { secretValues: string[] } = { secretValues: [] };

  readonly instanceService = {
    findAll: vi.fn().mockResolvedValue([]),
    findByNodeId: vi.fn().mockResolvedValue([]),
    findByDeploymentId: vi.fn().mockResolvedValue([]),
    findByKey: vi.fn().mockResolvedValue(null),
    isOnOlderSettings: vi.fn().mockReturnValue(false),
  };

  readonly deploymentService = {
    findAll: vi.fn().mockResolvedValue([]),
    findWithThrow: vi.fn(),
    getBackend: vi.fn().mockReturnValue(BackendId.LLAMA_CPP),
    resolveConfiguration: vi.fn().mockReturnValue({ backend: BackendId.LLAMA_CPP, entries: [], configuration: {} }),
    problemOfSaved: vi.fn().mockResolvedValue(null),
  };

  readonly nodeService = {
    findAll: vi.fn().mockResolvedValue([]),
    findAndCount: vi.fn().mockResolvedValue([[], 0]),
    findWithThrow: vi.fn(),
    getState: vi.fn().mockReturnValue(NodeState.ONLINE),
    getUnavailableReason: vi.fn().mockReturnValue(null),
  };

  readonly nodeStateService = { getStartedDate: vi.fn().mockReturnValue(null) };

  readonly gpuService = {
    findAll: vi.fn().mockResolvedValue([]),
    findByNodeId: vi.fn().mockResolvedValue([]),
  };

  readonly telemetryService = { getTelemetry: vi.fn().mockReturnValue(null) };

  /** A module of the MCP read services named, on these mocks, beside any other providers a test adds. */
  compile(providers: Provider[]): Promise<TestingModule> {
    return Test.createTestingModule({
      providers: [
        McpFormat,
        ConfigurationRedactor,
        OutputScrubber,
        DeploymentStateService,
        InstanceReadService,
        ...providers,
        { provide: ConfigService, useValue: this.configService },
        { provide: InstanceService, useValue: this.instanceService },
        { provide: DeploymentService, useValue: this.deploymentService },
        { provide: NodeService, useValue: this.nodeService },
        { provide: NodeStateService, useValue: this.nodeStateService },
        { provide: GpuService, useValue: this.gpuService },
        { provide: TelemetryService, useValue: this.telemetryService },
      ],
    }).compile();
  }
}
