import { z } from 'zod';

export enum DevicePresentation {
  ENVIRONMENT = 'environment',

  DEVICE_REQUEST = 'deviceRequest',
}

export const ContainerSettings = z.strictObject({
  multiDevice: z.boolean(),

  cpuOffload: z.boolean(),

  devicePresentation: z.enum(DevicePresentation),

  /** Lists the device UUIDs in pin order in `CUDA_VISIBLE_DEVICES`. Set only for an engine that accepts UUIDs there. */
  pinOrderedDevices: z.boolean().optional(),

  stopGraceSeconds: z.number().int().min(0),

  sharedMemoryBytes: z.number().int().min(0),
});

export type ContainerSettings = z.infer<typeof ContainerSettings>;
