// The settings of the platform as VS Code keeps them, restated from RDCore.SDK.Protocols (LiveSettingsProtocol, ListSettingValueParams, SettingScope,
// PlatformInitializeParams): what the client answers the language server's workspace/configuration with, and how it changes a list it is asked to
// change (rdcore/settings/listValue). No VS Code API here, so the tests run the very same code.

/** The section the language server asks its client for (LiveSettingsProtocol.Section), and the first part of every key of the platform's settings. */
export const SettingsSection = "rdcore";

/** The request a server sends to have the client add an item to the list of a setting, or remove one from it (RDCorePlatformProtocol.ListSettingValue). */
export const ListSettingValueMethod = "rdcore/settings/listValue";

/** The platform's handshake, which follows LSP's initialize (RDCorePlatformProtocol.PlatformInitialize). */
export const PlatformInitializeMethod = "rdcore/platform/initialize";

/** Where a list is kept (SettingScope): the user's settings, or the settings of the workspace a document is in. */
export enum SettingScope {
    Platform = 0,
    Workspace = 1,
}

/** A change of a list, as the request carries it (ListSettingValueParams). */
export interface ListSettingValueParams {
    key: string;
    value: string;
    scope: SettingScope;
    remove?: boolean;
    document?: string | null;
}

/** What the client did with it (ListSettingValueResult). */
export interface ListSettingValueResult {
    applied: boolean;
    reason?: string;
}

/**
 * What the client says it expects of the language server in the platform's handshake (PlatformInitializeParams): the language server
 * (CoreServerComponent.LanguageServer), which asks it to change a list (the ListSettingValue capability).
 */
export const PlatformInitializeParams = {
    expectedComponent: 1,
    expected: { languageServer: { listSettingValue: { isSupported: true } } },
} as const;

/** What VS Code's inspect() says of the section: its value at each scope a user sets it at, each only what is set there. */
export interface InspectedSection {
    globalValue?: unknown;
    workspaceValue?: unknown;
    workspaceFolderValue?: unknown;
}

/** A setting the extension contributes: its key, and its scope (package.json contributes.configuration). */
export interface ContributedSetting {
    key: string;
    scope?: string;
}

/** What contributedSettings reads of package.json. */
type ContributingPackage = { contributes: { configuration: { properties?: Record<string, { scope?: string }> }[] } };

/** The settings package.json contributes: the properties of each category of its contributes.configuration. */
export function contributedSettings(packageJson: ContributingPackage): ContributedSetting[] {
    return packageJson.contributes.configuration.flatMap(category =>
        Object.entries(category.properties ?? {}).map(([key, property]) => ({ key, scope: property.scope })));
}

/**
 * The keys a workspace does not set, under the section, each part lower-cased: those of the settings that are the machine's alone. VS Code drops a
 * workspace's value of a machine key written in the key's own case; this catches one written in another case, which the language server would read, as
 * it reads keys without regard to case.
 */
export function machineKeysOf(settings: readonly ContributedSetting[]): string[] {
    const prefix = `${SettingsSection}.`;
    return settings
        .filter(setting => setting.scope === "machine" && setting.key.toLowerCase().startsWith(prefix))
        .map(setting => setting.key.substring(prefix.length).toLowerCase());
}

/**
 * What the client answers for the section: what a user set, in their settings, then the workspace's, then its folder's, each over the one
 * before. A setting no one set is not answered, so the language server keeps its own value of it, and never takes VS Code's default for one.
 * A workspace's value of a machine key is not answered.
 */
export function setValuesOf(inspected: InspectedSection | undefined, machineKeys: readonly string[] = []): Record<string, unknown> {
    const answer: Record<string, unknown> = {};
    if (!inspected) {
        return answer;
    }

    mergeInto(answer, inspected.globalValue, []);
    for (const workspace of [inspected.workspaceValue, inspected.workspaceFolderValue]) {
        mergeInto(answer, workspace, machineKeys);
    }

    return answer;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// sets each value of what is set at a scope over what the target has, a member being the same whatever its case (as the server reads it); an object
// is merged member by member, any other value (a list too) replaces. An object nothing is merged into is not added.
function mergeInto(target: Record<string, unknown>, set: unknown, excluded: readonly string[], path = ""): void {
    if (!isObject(set)) {
        return;
    }

    for (const [given, value] of Object.entries(set)) {
        const key = path ? `${path}.${given.toLowerCase()}` : given.toLowerCase();
        if (excluded.includes(key) || value === undefined) {
            continue;
        }

        const name = Object.keys(target).find(member => member.toLowerCase() === given.toLowerCase()) ?? given;
        if (isObject(value)) {
            const member = isObject(target[name]) ? target[name] : {};
            mergeInto(member, value, excluded, key);
            if (Object.keys(member).length > 0) {
                target[name] = member;
            }
        } else {
            target[name] = value;
        }
    }
}

/** Where a value of one of VS Code's settings is set: the user's settings, the workspace's, or a folder's of a workspace of several. */
export type SettingLevel = "user" | "workspace" | "folder";

/** What VS Code's inspect() says of a setting for a language: its value at each level, for all languages and for that one. Its defaults are left out. */
export interface InspectedValue<T> {
    globalValue?: T;
    workspaceValue?: T;
    workspaceFolderValue?: T;
    globalLanguageValue?: T;
    workspaceLanguageValue?: T;
    workspaceFolderLanguageValue?: T;
}

/** The setting that gives a user's own encoding settings back to their files of a language: what to write for the language, and at which level. */
export interface EncodingToKeep {
    key: "files.autoGuessEncoding" | "files.candidateGuessEncodings";
    value: boolean | string[];
    level: SettingLevel;
}

// the encodings the extension's own defaults read (package.json configurationDefaults): utf8bom is known by its mark.
const EncodingsRead = ["utf8", "utf8bom", "windows1252"];

/**
 * The setting that keeps what a user chose for the encoding of their files of a language, when the extension's defaults for it (guess between UTF-8
 * and Windows-1252) win over that choice. Undefined when the defaults read the encodings the
 * user chose, or when the user set their own candidates, or no guess, for the language.
 */
export function encodingToKeep(
    encoding: InspectedValue<string> | undefined,
    autoGuess: InspectedValue<boolean> | undefined,
    candidates: InspectedValue<string[]> | undefined,
): EncodingToKeep | undefined {
    // turned on for the language alone, a guess is still made among the defaults' candidates.
    const guess = languageValueOf(autoGuess) ?? valueOf(autoGuess);
    if (languageValueOf(candidates) || languageValueOf(autoGuess)?.value === false) {
        return undefined;
    }

    const isTheirs = (name: string) => !EncodingsRead.includes(name);
    if (guess?.value === true) {
        // VS Code guessed for them already, among the candidates they set, or among all the encodings it knows.
        const among = valueOf(candidates);
        return among?.value.length && !among.value.some(isTheirs)
            ? undefined
            : { key: "files.candidateGuessEncodings", value: among?.value ?? [], level: among?.level ?? guess.level };
    }

    const chosen = languageValueOf(encoding) ?? valueOf(encoding);
    return chosen && isTheirs(chosen.value) ? { key: "files.autoGuessEncoding", value: false, level: chosen.level } : undefined;
}

// the value VS Code takes of those set for the language, or for all languages: the folder's, else the workspace's, else the user's.
function languageValueOf<T>(inspected: InspectedValue<T> | undefined): { value: T; level: SettingLevel } | undefined {
    return firstSet(inspected?.workspaceFolderLanguageValue, inspected?.workspaceLanguageValue, inspected?.globalLanguageValue);
}

function valueOf<T>(inspected: InspectedValue<T> | undefined): { value: T; level: SettingLevel } | undefined {
    return firstSet(inspected?.workspaceFolderValue, inspected?.workspaceValue, inspected?.globalValue);
}

function firstSet<T>(folder: T | undefined, workspace: T | undefined, user: T | undefined): { value: T; level: SettingLevel } | undefined {
    return folder !== undefined ? { value: folder, level: "folder" }
        : workspace !== undefined ? { value: workspace, level: "workspace" }
        : user !== undefined ? { value: user, level: "user" }
        : undefined;
}

/** The key VS Code keeps a setting of the platform under (Analysis.DisabledDiagnostics), as the extension contributes it: the server reads it in any case. */
export function contributedKeyOf(key: string, contributed: readonly ContributedSetting[]): string | undefined {
    const wanted = `${SettingsSection}.${key}`.toLowerCase();
    return contributed.find(setting => setting.key.toLowerCase() === wanted)?.key;
}

/**
 * A list with an item added, or removed: undefined when the list is already what was asked, holding the item or not. An item is the same item
 * whatever its case, as a diagnostic's code and a name are.
 */
export function changedList(list: readonly string[] | undefined, value: string, remove: boolean): string[] | undefined {
    const items = list ?? [];
    const same = (item: string) => item.toLowerCase() === value.toLowerCase();
    if (remove) {
        return items.some(same) ? items.filter(item => !same(item)) : undefined;
    }

    return items.some(same) ? undefined : [...items, value];
}
