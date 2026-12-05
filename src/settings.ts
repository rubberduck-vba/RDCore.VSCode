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

/** The settings package.json contributes, whether its contributes.configuration is one category or several. */
export function contributedSettings(packageJson: unknown): ContributedSetting[] {
    const configuration = (packageJson as { contributes?: { configuration?: unknown } } | undefined)?.contributes?.configuration;
    const categories = Array.isArray(configuration) ? configuration : configuration ? [configuration] : [];
    return categories.flatMap(category =>
        Object.entries((category as { properties?: Record<string, { scope?: string }> }).properties ?? {})
            .map(([key, property]) => ({ key, scope: property?.scope })));
}

/**
 * The keys a workspace does not set, under the section, each part lower-cased: those of the settings that are the machine's or the application's
 * alone. VS Code reads no workspace value of one, and neither does the language server.
 */
export function machineKeysOf(settings: readonly ContributedSetting[]): string[] {
    const prefix = `${SettingsSection}.`;
    return settings
        .filter(setting => (setting.scope === "machine" || setting.scope === "application") && setting.key.toLowerCase().startsWith(prefix))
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
