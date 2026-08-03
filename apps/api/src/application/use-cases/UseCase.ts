/**
 * Every use case is a class with a single `execute` method.
 *
 * The uniformity is the point: a controller is always "validate input, call
 * `execute`, serialize output", which keeps business rules out of the HTTP layer
 * and makes each rule independently testable.
 */
export interface UseCase<TInput, TOutput> {
  execute(input: TInput): Promise<TOutput>;
}

/** Result of a cache-aware use case, so the HTTP layer can set `X-Cache`. */
export interface CacheAware<T> {
  data: T;
  cacheHit: boolean;
}
