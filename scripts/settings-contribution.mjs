// The platform's settings, as the extension contributes them: made by a platform (rdc config --schema vscode <folder>), never by hand.
//
//   node scripts/settings-contribution.mjs <folder>   takes the files rdc wrote in <folder> into settings/, and merges them into package.json
//                                                     and package.nls*.json
//   node scripts/settings-contribution.mjs            merges settings/ again
//   node scripts/settings-contribution.mjs --check    fails when package.json or a package.nls file is not what settings/ makes it
//
// The extension's own settings (rdcore.platformRoot, rdcore.trace.server) are its first category, which a merge keeps; each section of the platform's
// settings is a category after it. A text of the platform's settings is replaced in each package.nls file, and one the platform no longer has is removed.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ConfigurationFile = "rdcore.configuration.json";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const settingsFolder = path.join(root, "settings");

// rdcore.nls.json is the first language's texts, which package.nls.json has; rdcore.nls.fr.json is French, which package.nls.fr.json has.
const textsFiles = folder => fs.readdirSync(folder).filter(file => /^rdcore\.nls(\.[a-z-]+)?\.json$/i.test(file)).sort();
const packageNlsOf = textsFile => textsFile.replace(/^rdcore\.nls/i, "package.nls");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const jsonText = value => JSON.stringify(value, null, 2) + "\n";

/**
 * package.json with the platform's categories after the extension's own, and each package.nls file with the platform's texts in place of the ones it had.
 * @param packageJson the extension's package.json.
 * @param packageNls the texts of each package.nls file, by file name.
 * @param generated the configuration and the texts rdc wrote, by package.nls file name; and the texts it wrote before (`previous`), which are removed.
 */
export function merged(packageJson, packageNls, generated) {
    const configuration = packageJson.contributes.configuration;
    const categories = Array.isArray(configuration) ? configuration : [configuration];
    // a category of the platform's settings is one rdc made (rdcore.<section>): the ones it made before are replaced, whatever sections it makes now.
    const own = categories.filter(category => !(category.id ?? "").startsWith("rdcore."));
    const json = { ...packageJson, contributes: { ...packageJson.contributes, configuration: [...own, ...generated.configuration] } };

    const nls = {};
    for (const [file, texts] of Object.entries(packageNls)) {
        const kept = Object.fromEntries(Object.entries(texts).filter(([key]) => !(generated.previous[file] ?? {})[key]));
        nls[file] = { ...kept, ...(generated.texts[file] ?? {}) };
    }

    return { packageJson: json, packageNls: nls };
}

function readGenerated(folder) {
    const texts = {};
    for (const file of textsFiles(folder)) {
        texts[packageNlsOf(file)] = readJson(path.join(folder, file));
    }

    return { configuration: readJson(path.join(folder, ConfigurationFile)), texts };
}

function main(args) {
    const check = args.includes("--check");
    const from = args.find(arg => arg !== "--check");
    const previous = fs.existsSync(settingsFolder) ? readGenerated(settingsFolder).texts : {};
    if (from) {
        fs.rmSync(settingsFolder, { recursive: true, force: true });
        fs.mkdirSync(settingsFolder);
        for (const file of [ConfigurationFile, ...textsFiles(from)]) {
            fs.copyFileSync(path.join(from, file), path.join(settingsFolder, file));
        }
    }

    const generated = { ...readGenerated(settingsFolder), previous };
    const packageNls = {};
    for (const file of Object.keys(generated.texts)) {
        const nlsFile = path.join(root, file);
        packageNls[file] = fs.existsSync(nlsFile) ? readJson(nlsFile) : {};
    }

    const result = merged(readJson(path.join(root, "package.json")), packageNls, generated);
    const files = { "package.json": result.packageJson, ...result.packageNls };
    const stale = Object.entries(files).filter(([file, value]) => !fs.existsSync(path.join(root, file))
        || fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n") !== jsonText(value));
    if (check) {
        for (const [file] of stale) {
            console.error(`${file} is not what settings/ makes it: run node scripts/settings-contribution.mjs`);
        }

        return stale.length === 0 ? 0 : 1;
    }

    for (const [file, value] of stale) {
        fs.writeFileSync(path.join(root, file), jsonText(value));
    }

    console.log(`${generated.configuration.length} categories of the platform's settings in package.json; ${stale.length} file(s) written.`);
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    process.exitCode = main(process.argv.slice(2));
}
