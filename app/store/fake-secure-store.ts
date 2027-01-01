// Stands in for expo-secure-store in tests.
export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;

/** What the phone's secure store holds. Set `isShut` to make every call fail. */
export const secureStore = { items: new Map<string, string>(), isShut: false };

function whenOpen<Result>(task: () => Result): Promise<Result> {
  return secureStore.isShut ? Promise.reject(new Error("Shut")) : Promise.resolve(task());
}

export const getItemAsync = jest.fn((name: string) =>
  whenOpen(() => secureStore.items.get(name) ?? null),
);

export const setItemAsync = jest.fn((name: string, value: string, _options: object) =>
  whenOpen(() => {
    secureStore.items.set(name, value);
  }),
);

export const deleteItemAsync = jest.fn((name: string) =>
  whenOpen(() => {
    secureStore.items.delete(name);
  }),
);
