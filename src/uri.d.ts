export interface Location {
  type: 'ocapn-peer';
  designator: string;
  transport: string;
  hints: Record<string, string> | false;
}
/** Format a peer locator, or a sturdyref URI when a swissnum is given. */
export function formatUri(location: Omit<Location, 'type'>, swissnum?: Uint8Array): string;
/** Parse an `ocapn://` URI. `swissnum` is undefined for a peer locator. */
export function parseUri(uri: string): { location: Location; swissnum: Uint8Array | undefined };
