// Our own lint rules catch what they are there for.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../", import.meta.url));
const eslint = new ESLint({ cwd: root });

/** Whether the lint stops this code in a screen. It needs the path of a file that exists. */
async function stopsBox(code: string) {
  const filePath = join(root, "app/screens/accounts/signup/text-field.tsx");
  const [result] = await eslint.lintText(code, { filePath });
  assert.ok(result);
  assert.ok(!result.messages.some((message) => message.fatal), "The code can't be read");
  return result.messages.some((message) => message.ruleId === "no-restricted-syntax");
}

const boxes = {
  "a plain box": `import { TextInput } from "react-native"; export const box = <TextInput />;`,
  "a renamed box": `import { TextInput as Input } from "react-native"; export const box = <Input />;`,
  "a box off the whole package": `import * as RN from "react-native"; export const box = <RN.TextInput />;`,
};
for (const [name, code] of Object.entries(boxes)) {
  test(`a screen can't use ${name}`, async () => {
    assert.equal(await stopsBox(code), true);
  });
}

test("a screen can use TypedInput", async () => {
  const code = `import { TypedInput } from "../../../ui/typed-input"; export const box = <TypedInput value="" onChangeText={() => {}} />;`;
  assert.equal(await stopsBox(code), false);
});
