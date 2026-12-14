declare const refBrand: unique symbol;

type Fn = (...args: any[]) => any;
type Primitive = string | number | bigint | boolean | symbol | null | undefined | void;
type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * A capability: a reference to an object or function that may live in
 * another vat. Calling a method sends a message and returns a `RefPromise`.
 */
export type Ref<T = any> = IsAny<T> extends true
  ? any
  : { readonly [refBrand]: T } & Methods<T> & (T extends Fn ? Call<T> : unknown);

/**
 * The result of a call: a promise for what arrives, which also accepts
 * further calls and field reads before it settles (pipelining).
 */
export type RefPromise<T> = IsAny<T> extends true
  ? any
  : Promise<Received<T>> & Pipeline<T>;

/** A value of type T as seen by the party it was passed to. */
export type Received<T> = IsAny<T> extends true
  ? any
  : T extends { readonly [refBrand]: unknown }
    ? T
    : T extends PromiseLike<infer U>
      ? RefPromise<U>
      : T extends Fn
        ? Ref<T>
        : T extends Primitive | Error
          ? T
          : { readonly [K in keyof T]: Received<T[K]> };

/** What may be passed where the receiver expects a T. */
export type Sendable<T> = IsAny<T> extends true
  ? any
  : T extends { readonly [refBrand]: infer U }
    ? T | PromiseLike<T> | (U extends Fn ? U : never)
    : T extends Fn
      ? T | { readonly [refBrand]: T } | PromiseLike<{ readonly [refBrand]: T }>
      : T extends Primitive | Error
        ? T | PromiseLike<T>
        : { readonly [K in keyof T]: Sendable<T[K]> } | PromiseLike<T>;

type SendableArgs<A extends unknown[]> = { [K in keyof A]: Sendable<A[K]> };

type Call<F extends Fn> = (
  ...args: SendableArgs<Parameters<F>>
) => RefPromise<Awaited<ReturnType<F>>>;

type Methods<T> = {
  readonly [K in keyof T as K extends 'then' | 'catch' | 'finally'
    ? never
    : T[K] extends Fn
      ? K
      : never]: T[K] extends Fn ? Call<T[K]> : never;
};

type Pipeline<T> = T extends { readonly [refBrand]: infer U }
  ? Methods<U> & (U extends Fn ? Call<U> : unknown)
  : T extends Fn
    ? Call<T>
    : T extends Primitive | Error
      ? unknown
      : { readonly [K in keyof T]: RefPromise<T[K]> };

/**
 * Make a ref.
 *
 * - `ref(object)` exports the object's methods, own and inherited, as a
 *   capability. Its other properties stay private.
 * - `ref(fn)` exports a callable capability.
 * - `ref(promise)` is a ref to whatever the promise resolves to.
 * - `ref(r.field)` is a ref to that field of the record `r` promises.
 * - `ref(aRef)` returns it unchanged.
 */
export function ref<T>(value: PromiseLike<T>): RefPromise<T>;
export function ref<T extends object>(value: T): Ref<T>;

/**
 * Send without asking for a reply: `sendOnly(cap).method(...args)` or
 * `sendOnly(fn)(...args)`. Nothing is returned and failures are not reported.
 */
export function sendOnly<T>(target: Ref<T> | RefPromise<Ref<T>> | T): SendOnly<T>;
export type SendOnly<T> = IsAny<T> extends true
  ? any
  : {
      readonly [K in keyof T as T[K] extends Fn ? K : never]: T[K] extends Fn
        ? (...args: SendableArgs<Parameters<T[K]>>) => void
        : never;
    } & (T extends Fn
      ? (...args: SendableArgs<Parameters<T>>) => void
      : unknown);

/** The Endo presence or promise behind a ref, for use with `E()`. */
export function unwrap(ref: unknown): unknown;

/** True if the value is a ref made by this package. */
export function isRef(value: unknown): value is Ref<unknown>;
