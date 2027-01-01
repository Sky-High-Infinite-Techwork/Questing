// Stands in for expo-file-system in tests, with real folders and files on this computer. Files are
// sent and loaded with fetch, which the tests replace.
import { newFolder } from "./fake-sqlite";

const files = jest.requireActual<{
  existsSync: (path: string) => boolean;
  readdirSync: (path: string) => string[];
  mkdirSync: (path: string, options: { recursive: true }) => void;
  readFileSync: (path: string) => Uint8Array<ArrayBuffer>;
  rmSync: (path: string, options: { recursive: true }) => void;
  statSync: (path: string) => { size: number; isDirectory: () => boolean };
  writeFileSync: (path: string, content: Uint8Array) => void;
}>("node:fs");

export const Paths = {
  document: `file://${newFolder()}`,
  cache: `file://${newFolder()}`,
  availableDiskSpace: 1e9,
};

class Entry {
  readonly uri: string;
  constructor(...parts: (string | Entry)[]) {
    this.uri = parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  }
  protected get path() {
    return this.uri.replace("file://", "");
  }
  get name() {
    return this.uri.split("/").at(-1) ?? "";
  }
  get exists() {
    return files.existsSync(this.path);
  }
  delete() {
    files.rmSync(this.path, { recursive: true });
  }
}

export class Directory extends Entry {
  create() {
    files.mkdirSync(this.path, { recursive: true });
  }
  list(): (Directory | File)[] {
    return files.readdirSync(this.path).map((name) => {
      const isFolder = files.statSync(`${this.path}/${name}`).isDirectory();
      return isFolder ? new Directory(this, name) : new File(this, name);
    });
  }
}

export class File extends Entry {
  static async downloadFileAsync(url: string, to: File, options: { signal?: AbortSignal }) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(`The store said ${String(response.status)}.`);
    to.write(new Uint8Array(await response.arrayBuffer()));
    return to;
  }
  get size() {
    return this.exists ? files.statSync(this.path).size : 0;
  }
  write(content: Uint8Array) {
    files.writeFileSync(this.path, content);
  }
  bytes() {
    return Promise.resolve(files.readFileSync(this.path));
  }
  text() {
    return Promise.resolve(new TextDecoder().decode(files.readFileSync(this.path)));
  }
  async upload(
    url: string,
    {
      httpMethod,
      headers,
      signal,
    }: { httpMethod: string; headers: HeadersInit; signal: AbortSignal },
  ) {
    const body = files.readFileSync(this.path);
    const response = await fetch(url, { method: httpMethod, headers, body, signal });
    return { status: response.status, body: "", headers: {} };
  }
}
