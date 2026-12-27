// Stands in for expo-file-system's folders in tests, with real folders on this computer.
import { newFolder } from "./fake-sqlite";

const files = jest.requireActual<{
  existsSync: (path: string) => boolean;
  readdirSync: (path: string) => string[];
  rmSync: (path: string, options: { recursive: true }) => void;
}>("node:fs");

export const Paths = { document: `file://${newFolder()}` };

export class Directory {
  readonly uri: string;
  constructor(...parts: (string | Directory)[]) {
    this.uri = parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  }
  private get path() {
    return this.uri.replace("file://", "");
  }
  get name() {
    return this.uri.split("/").at(-1) ?? "";
  }
  get exists() {
    return files.existsSync(this.path);
  }
  list() {
    return files.readdirSync(this.path).map((name) => new Directory(this, name));
  }
  delete() {
    files.rmSync(this.path, { recursive: true });
  }
}
