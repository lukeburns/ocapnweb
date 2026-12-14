import type { Ref, RefPromise } from './index.js';

/** An Endo netlayer factory, as accepted by `client.registerNetlayer`. */
export type Netlayer = (handlers: any, logger: Logger) => unknown;

export interface Logger {
  log(...args: unknown[]): void;
  info(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface Peer {
  /**
   * A ref to the capability behind a sturdyref URI. Returns at once; calls
   * are pipelined behind the connection. Given anything else, behaves like
   * the `ref` exported by 'ocap-proxy'.
   */
  ref<T = any>(uri: string): RefPromise<Ref<T>>;
  ref<T>(value: PromiseLike<T>): RefPromise<T>;
  ref<T extends object>(value: T): Ref<T>;
  /** Publish a capability and return its sturdyref URI. */
  publish(
    capability: unknown,
    options?: { name?: string; transport?: string },
  ): Promise<string>;
  /** Withdraw a publication. Returns whether the URI was published here. */
  unpublish(uri: string): boolean;
  /** Close every connection and stop listening. */
  close(): void;
  /** This peer's locator URIs, one per netlayer. */
  readonly locations: readonly string[];
  /** The underlying `@endo/ocapn` client. */
  readonly client: unknown;
  [Symbol.dispose](): void;
}

/** Make a peer: the object that holds network authority. */
export function makePeer(
  netlayers: Netlayer | Netlayer[],
  options?: { logger?: Logger },
): Promise<Peer>;
