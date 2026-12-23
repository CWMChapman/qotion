// The name, licence, source address and licence texts of one installed npm package.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const LICENCE_FILE = /^(licen[cs]e|copying|notice|ofl)([-._].*)?$/i;

const text = (value: unknown, key: string): string => {
  const found: unknown = typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  return typeof found === "string" ? found : "";
};

export function packageNotice(folder: string): string {
  const pkg: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const repository: unknown = typeof pkg === "object" && pkg !== null ? Reflect.get(pkg, "repository") : undefined;
  const source = typeof repository === "string" ? repository : text(repository, "url");
  const texts = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENCE_FILE.test(entry.name))
    .map((entry) => readFileSync(join(folder, entry.name), "utf8").trim());
  const title = `${text(pkg, "name")} ${text(pkg, "version")} (${text(pkg, "license") || "see below"})`;
  return ["-".repeat(80), title, source, "", ...texts, ""].join("\n");
}
