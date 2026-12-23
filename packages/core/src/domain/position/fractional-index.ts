const BASE_62_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const INTEGER_ZERO = "a0";
const SMALLEST_INTEGER = "A00000000000000000000000000";

function getIntegerLength(head: string): number {
  if (head >= "a" && head <= "z") {
    return head.charCodeAt(0) - "a".charCodeAt(0) + 2;
  }
  if (head >= "A" && head <= "Z") {
    return "Z".charCodeAt(0) - head.charCodeAt(0) + 2;
  }
  throw new RangeError(`Invalid order key head: ${head}`);
}

function validateOrderKey(key: string): void {
  if (key === SMALLEST_INTEGER) {
    throw new RangeError(`Invalid order key: ${key}`);
  }
  if (key.length === 0) {
    throw new RangeError("Order key cannot be empty");
  }
  const intLen = getIntegerLength(key.slice(0, 1));
  if (key.length < intLen) {
    throw new RangeError(`Invalid order key length: ${key}`);
  }
  for (let i = 0; i < key.length; i++) {
    if (!BASE_62_DIGITS.includes(key.slice(i, i + 1))) {
      throw new RangeError(`Invalid order key character in: ${key}`);
    }
  }
  if (key.length > intLen && key.endsWith("0")) {
    throw new RangeError(`Order key fractional part cannot end in 0: ${key}`);
  }
}

function incrementInteger(x: string): string | null {
  const head = x.slice(0, 1);
  const digs = x.slice(1).split("");
  let carry = true;
  for (let i = digs.length - 1; carry && i >= 0; i--) {
    const idx = BASE_62_DIGITS.indexOf(digs[i] ?? "0") + 1;
    if (idx === BASE_62_DIGITS.length) {
      digs[i] = "0";
    } else {
      digs[i] = BASE_62_DIGITS.slice(idx, idx + 1);
      carry = false;
    }
  }
  if (!carry) {
    return head + digs.join("");
  }
  if (head === "Z") {
    return INTEGER_ZERO;
  }
  if (head === "z") {
    return null;
  }
  const nextHead = String.fromCharCode(head.charCodeAt(0) + 1);
  const nextLen = nextHead >= "a" ? digs.length + 1 : digs.length - 1;
  return nextHead + "0".repeat(nextLen);
}

function decrementInteger(x: string): string | null {
  const head = x.slice(0, 1);
  const digs = x.slice(1).split("");
  let borrow = true;
  for (let i = digs.length - 1; borrow && i >= 0; i--) {
    const idx = BASE_62_DIGITS.indexOf(digs[i] ?? "0") - 1;
    if (idx === -1) {
      digs[i] = "z";
    } else {
      digs[i] = BASE_62_DIGITS.slice(idx, idx + 1);
      borrow = false;
    }
  }
  if (!borrow) {
    return head + digs.join("");
  }
  if (head === "a") {
    return "Zz";
  }
  if (head === "A") {
    return null;
  }
  const prevHead = String.fromCharCode(head.charCodeAt(0) - 1);
  const prevLen = prevHead <= "Z" ? digs.length + 1 : digs.length - 1;
  return prevHead + "z".repeat(prevLen);
}

function midpoint(a: string, b: string): string {
  let n = 0;
  while (n < b.length && (a[n] ?? "0") === b[n]) {
    n++;
  }
  if (n > 0) {
    return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a.length > 0 ? BASE_62_DIGITS.indexOf(a.slice(0, 1)) : 0;
  const digitB = b.length > 0 ? BASE_62_DIGITS.indexOf(b.slice(0, 1)) : BASE_62_DIGITS.length;
  if (digitB - digitA > 1) {
    const midDigit = Math.round(0.5 * (digitA + digitB));
    return BASE_62_DIGITS.slice(midDigit, midDigit + 1);
  }
  if (b.length > 1) {
    return b.slice(0, 1);
  }
  const head = BASE_62_DIGITS.slice(digitA, digitA + 1);
  return head + midpoint(a.slice(1), "");
}

function keyBefore(b: string): string {
  const ib = getIntegerLength(b.slice(0, 1));
  const intB = b.slice(0, ib);
  const fracB = b.slice(ib);
  if (intB === SMALLEST_INTEGER) {
    return intB + midpoint("", fracB);
  }
  if (fracB.length > 0) {
    return intB;
  }
  const dec = decrementInteger(intB);
  if (dec === null) {
    throw new RangeError("Cannot decrement smallest order key");
  }
  return dec;
}

function keyAfter(a: string): string {
  const ia = getIntegerLength(a.slice(0, 1));
  const intA = a.slice(0, ia);
  const fracA = a.slice(ia);
  const inc = incrementInteger(intA);
  if (inc !== null) {
    return inc;
  }
  return intA + midpoint(fracA, "");
}

function keyBetweenPair(left: string, right: string): string {
  const ia = getIntegerLength(left.slice(0, 1));
  const ib = getIntegerLength(right.slice(0, 1));
  const intA = left.slice(0, ia);
  const intB = right.slice(0, ib);
  if (intA === intB) {
    return intA + midpoint(left.slice(ia), right.slice(ib));
  }
  const inc = incrementInteger(intA);
  if (inc !== null && inc < right) {
    return inc;
  }
  return intA + midpoint(left.slice(ia), "");
}

/** Generate a base-62 fractional index key strictly between `a` and `b` in COLLATE "C" order. */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null) {
    validateOrderKey(a);
  }
  if (b !== null) {
    validateOrderKey(b);
  }
  if (a === null && b === null) {
    return INTEGER_ZERO;
  }
  if (a === null && b !== null) {
    return keyBefore(b);
  }
  if (b === null && a !== null) {
    return keyAfter(a);
  }
  if (a !== null && b !== null) {
    if (a >= b) {
      throw new RangeError(`Expected a < b, got "${a}" >= "${b}"`);
    }
    return keyBetweenPair(a, b);
  }
  return INTEGER_ZERO;
}

/** Generate `n` evenly spread base-62 keys strictly between `a` and `b`. */
export function keysBetween(a: string | null, b: string | null, n: number): string[] {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError(`Expected non-negative integer n, got ${n}`);
  }
  if (a !== null && b !== null && a >= b) {
    throw new RangeError(`Expected a < b, got "${a}" >= "${b}"`);
  }
  if (n === 0) {
    return [];
  }
  if (n === 1) {
    return [keyBetween(a, b)];
  }
  if (b === null) {
    let cur = keyBetween(a, null);
    const out = [cur];
    for (let i = 1; i < n; i++) {
      cur = keyBetween(cur, null);
      out.push(cur);
    }
    return out;
  }
  if (a === null) {
    let cur = keyBetween(null, b);
    const out = [cur];
    for (let i = 1; i < n; i++) {
      cur = keyBetween(null, cur);
      out.push(cur);
    }
    return out.reverse();
  }
  const mid = Math.floor(n / 2);
  const c = keyBetween(a, b);
  return [...keysBetween(a, c, mid), c, ...keysBetween(c, b, n - mid - 1)];
}
