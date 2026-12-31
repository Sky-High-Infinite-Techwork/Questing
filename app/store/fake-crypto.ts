// Stands in for expo-crypto in tests, with this computer's own random numbers.
const { randomBytes, randomUUID } = jest.requireActual<{
  randomBytes: (size: number) => Uint8Array;
  randomUUID: () => string;
}>("node:crypto");

export { randomUUID };

export const getRandomBytesAsync = (size: number) =>
  Promise.resolve(new Uint8Array(randomBytes(size)));
