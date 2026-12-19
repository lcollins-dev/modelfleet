export interface IWithheldValue {
  value: string;

  /** Held under a name that looks secret, rather than withheld for being an environment value. */
  secretName: boolean;
}
