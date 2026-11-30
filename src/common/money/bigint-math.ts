export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  assertDivision(numerator, denominator);
  return (numerator + denominator - 1n) / denominator;
}

export function floorDiv(numerator: bigint, denominator: bigint): bigint {
  assertDivision(numerator, denominator);
  return numerator / denominator;
}

export function minBigint(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function maxBigint(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function assertDivision(numerator: bigint, denominator: bigint): void {
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError(
      `Unsupported division ${numerator} / ${denominator}: expected numerator >= 0 and denominator > 0`,
    );
  }
}
