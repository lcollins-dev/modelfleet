import { BackendDefinition, DevicePresentation, imageVariantOf } from '../../../definition';
import { IInstancePins } from '../../../launch';
import { IContainerDevice } from '../specification';

const VISIBLE_DEVICES_VARIABLE = 'NVIDIA_VISIBLE_DEVICES';

/** CUDA otherwise numbers the devices a request exposes fastest first, then by bus. */
const CUDA_ORDER_VARIABLE = 'CUDA_VISIBLE_DEVICES';

const DEVICE_SEPARATOR = ',';

export class ContainerDevices {
  constructor(
    private readonly definition: BackendDefinition,
    private readonly pins: IInstancePins
  ) {}

  requested(): IContainerDevice[] {
    return this.presentsByVariable() ? [] : this.pins.gpus.map(deviceKey => ({ deviceKey }));
  }

  /** Belong after every other variable. Empty on the CPU alone, since the toolkit reads an unset one as every card. */
  variables(): [string, string][] {
    const deviceKeys = this.pins.gpus.join(DEVICE_SEPARATOR);

    if (this.presentsByVariable()) {
      return [[VISIBLE_DEVICES_VARIABLE, deviceKeys]];
    }

    return this.definition.container.pinOrderedDevices === true && deviceKeys.length > 0
      ? [[CUDA_ORDER_VARIABLE, deviceKeys]]
      : [];
  }

  names(): string[] {
    const prefix = this.definition.deviceNames?.[imageVariantOf(this.pins)];

    return prefix === undefined ? [] : this.pins.gpus.map((_, position) => `${prefix}${position}`);
  }

  private presentsByVariable(): boolean {
    return this.definition.container.devicePresentation === DevicePresentation.ENVIRONMENT;
  }
}
