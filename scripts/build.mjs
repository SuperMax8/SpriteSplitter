import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const projectRoot = process.cwd();
const outputDirectory = resolve(projectRoot, "dist");

if (dirname(outputDirectory) !== projectRoot) {
  throw new Error("The build output must stay inside the project directory");
}

rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });

for (const file of ["index.html", "styles.css"]) {
  cpSync(resolve(projectRoot, file), resolve(outputDirectory, file));
}

cpSync(resolve(projectRoot, "src"), resolve(outputDirectory, "src"), { recursive: true });
writeFileSync(resolve(outputDirectory, ".nojekyll"), "");

console.log(`Static build created in ${outputDirectory}`);
