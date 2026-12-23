declare global {
  var __TN_TEST_ROUTES__: boolean | undefined;
}

// Test routes are compiled in only when this flag is true; the prod bundle defines it false.
globalThis.__TN_TEST_ROUTES__ = true;

export {};
