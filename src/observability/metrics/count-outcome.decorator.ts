import { outcomeOf, outcomeOfResult } from './outcome.js';

type CountedMethod<This, Args extends unknown[], Result> = (
  this: This,
  ...args: Args
) => Promise<Result>;

export function CountOutcome<This, Args extends unknown[]>(
  record: (self: This, outcome: string, ...args: Args) => void,
) {
  return <Result extends { created: boolean }>(
    _target: object,
    _key: string | symbol,
    descriptor: TypedPropertyDescriptor<CountedMethod<This, Args, Result>>,
  ): void => {
    const original = descriptor.value!;
    descriptor.value = async function (this: This, ...args: Args) {
      try {
        const result = await original.apply(this, args);
        record(this, outcomeOfResult(result), ...args);
        return result;
      } catch (error) {
        record(this, outcomeOf(error), ...args);
        throw error;
      }
    };
  };
}
