import { ChildProcess, spawn } from "node:child_process";
import * as vscode from "vscode";
import {
    LanguageClient,
    LanguageClientOptions,
    Location as LspLocation,
    Position as LspPosition,
    Range as LspRange,
    ServerOptions,
    StreamInfo,
} from "vscode-languageclient/node";
import {
    DebugAdapterId,
    PlatformRootEnvironmentVariable,
    PlatformRootError,
    type WorkspaceFolderEntry,
    connectToPipe,
    findProjectFolder,
    isServed,
    mcpServerFor,
    prepareDebugAdapter,
    prepareLanguageServer,
    projectWorkspaceFolder,
    servedDocuments,
} from "./launch";
import {
    type ContributedSetting,
    type ListSettingValueParams,
    type ListSettingValueResult,
    ListSettingValueMethod,
    PlatformInitializeMethod,
    PlatformInitializeParams,
    SettingScope,
    SettingsSection,
    changedList,
    contributedKeyOf,
    contributedSettings,
    encodingToKeep,
    machineKeysOf,
    setValuesOf,
} from "./settings";

const ClientId = "rdcore";
const ClientName = "RDCore";

// the id of the extension's MCP server definition provider, as package.json contributes it (mcpServerDefinitionProviders).
const McpProviderId = "rdcore.assistantTools";

let client: LanguageClient | undefined;
let server: ChildProcess | undefined;
let output: vscode.LogOutputChannel;
// the settings package.json contributes, which are the ones a user changes in VS Code's settings.
let contributed: ContributedSetting[] = [];

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    output = vscode.window.createOutputChannel(ClientName, { log: true });
    contributed = contributedSettings(context.extension.packageJSON);
    context.subscriptions.push(output);

    context.subscriptions.push(
        vscode.commands.registerCommand("rdcore.restartServer", () => restart()),
        // the commands of the server's code actions and code lenses that the client runs itself (RDCore.SDK.Protocols RefactoringCommands).
        // rdcore.refactor is not among them: it is offered only to a client that declares the Refactoring capability, which this one does
        // not, and is given each refactoring's code action with its edit instead.
        vscode.commands.registerCommand("rdcore.rename", rename),
        vscode.commands.registerCommand("rdcore.showReferences", showReferences),
        vscode.commands.registerCommand("rdcore.goToLocation", goToLocation),
        vscode.debug.registerDebugAdapterDescriptorFactory(DebugAdapterId, new DebugAdapterFactory()),
        vscode.debug.registerDebugConfigurationProvider(DebugAdapterId, new DebugConfigurations()),
        vscode.lm.registerMcpServerDefinitionProvider(McpProviderId, mcpServers),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration("rdcore.platformRoot")) {
                mcpServers.refresh();
                if (client || hasRDCoreWork()) {
                    void restart();
                }
            }
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => mcpServers.refresh()),
    );

    // the editor also activates the extension to list its MCP servers (onMcpCollection), in any workspace: the language server starts for
    // an RDCore project, or once a module is opened, a file or an untitled buffer.
    if (hasRDCoreWork()) {
        void offerToKeepEncoding();
        await start();
    } else {
        const waiting = vscode.workspace.onDidOpenTextDocument(document => {
            if (isModule(document)) {
                waiting.dispose();
                void offerToKeepEncoding();
                void start();
            }
        });
        context.subscriptions.push(waiting);
    }
}

// the extension's defaults have VS Code guess between UTF-8 and Windows-1252 for its languages, and a guess wins over files.encoding. A user who
// chose another encoding, or a guess of their own, is told, at each start, until they keep it: nothing is written before they say so, and then where
// their own setting is.
async function offerToKeepEncoding(): Promise<void> {
    const writes = new Map<string, () => Thenable<void>>();
    for (const uri of vscode.workspace.workspaceFolders?.map(folder => folder.uri) ?? [undefined]) {
        for (const languageId of ["vba", "vbscript"]) {
            const settings = vscode.workspace.getConfiguration(undefined, { uri, languageId });
            const keep = encodingToKeep(settings.inspect("files.encoding"), settings.inspect("files.autoGuessEncoding"), settings.inspect("files.candidateGuessEncodings"));
            if (keep) {
                const target = keep.level === "user" ? vscode.ConfigurationTarget.Global
                    : keep.level === "workspace" ? vscode.ConfigurationTarget.Workspace
                    : vscode.ConfigurationTarget.WorkspaceFolder;
                writes.set([languageId, keep.level, keep.level === "folder" ? uri : ""].join(" "), () => settings.update(keep.key, keep.value, target, true));
            }
        }
    }

    if (writes.size === 0) {
        return;
    }

    const keepIt = vscode.l10n.t("Keep My Encoding");
    const message = vscode.l10n.t("RDCore: your encoding settings no longer apply to VBA and VBScript files, which now open as UTF-8 or Windows-1252. Saving a file that opened in the wrong encoding can damage its text. Keep your encoding before you edit, then close and reopen the files that are open.");
    if ((await vscode.window.showWarningMessage(message, keepIt)) !== keepIt) {
        return;
    }

    try {
        for (const write of writes.values()) {
            await write();
        }
    } catch (error) {
        // VS Code says why it did not write the settings file, in its user's language.
        void vscode.window.showErrorMessage((error as Error).message);
    }
}

function hasRDCoreWork(): boolean {
    return findProjectFolder(workspaceFolders().map(folder => folder.path)) !== undefined || vscode.workspace.textDocuments.some(isModule);
}

function isModule(document: vscode.TextDocument): boolean {
    return isServed({ scheme: document.uri.scheme, path: document.uri.path, languageId: document.languageId });
}

// the platform's assistant tools, as an MCP server the editor's chat lists (rdc mcp): one for the workspace's RDCore project, none when
// there is no project or no platform root. It asks the user nothing: the editor calls it eagerly.
class McpServers implements vscode.McpServerDefinitionProvider<vscode.McpStdioServerDefinition> {
    private readonly changed = new vscode.EventEmitter<void>();

    readonly onDidChangeMcpServerDefinitions = this.changed.event;

    refresh(): void {
        this.changed.fire();
    }

    provideMcpServerDefinitions(): vscode.McpStdioServerDefinition[] {
        const root = vscode.workspace.getConfiguration("rdcore").get<string>("platformRoot");
        let launch;
        try {
            launch = mcpServerFor(root, workspaceFolders().map(folder => folder.path));
        } catch (error) {
            if (error instanceof PlatformRootError) {
                output.appendLine(`No MCP server for the assistant tools: ${error.message}`);
                return [];
            }
            throw error;
        }

        if (!launch) {
            return [];
        }

        // the editor's own environment, with the platform root added.
        const server = new vscode.McpStdioServerDefinition(
            ClientName, launch.executable, launch.args, { [PlatformRootEnvironmentVariable]: launch.platformRoot }, launch.version);
        server.cwd = vscode.Uri.file(launch.cwd);
        return [server];
    }
}

const mcpServers = new McpServers();

export async function deactivate(): Promise<void> {
    await stop();
}

// the platform root the user set, or nothing, after telling them it is missing.
function platformRoot(): string | undefined {
    const root = vscode.workspace.getConfiguration("rdcore").get<string>("platformRoot")?.trim();
    if (!root) {
        void tellToOpenSettings("RDCore: set rdcore.platformRoot to the folder of a deployed RDCore platform (the folder of its rdcore.json).");
        return undefined;
    }

    return root;
}

async function tellToOpenSettings(message: string): Promise<void> {
    const open = vscode.l10n.t("Open Settings");
    if ((await vscode.window.showErrorMessage(message, open)) === open) {
        await vscode.commands.executeCommand("workbench.action.openSettings", "rdcore.platformRoot");
    }
}

function workspaceFolders(): WorkspaceFolderEntry[] {
    return (vscode.workspace.workspaceFolders ?? [])
        .filter(folder => folder.uri.scheme === "file")
        .map(folder => ({ path: folder.uri.fsPath, name: folder.name, index: folder.index }));
}

async function start(): Promise<void> {
    const root = platformRoot();
    const project = projectWorkspaceFolder(workspaceFolders());
    if (!root) {
        return;
    }

    if (!project) {
        void vscode.window.showWarningMessage(vscode.l10n.t("RDCore: open the folder of an RDCore project (.rdproj) to start the language server."));
        return;
    }

    const workspace = project.path;
    // checked here, so a platform root that can't be used is said once, plainly, instead of as a failed start.
    try {
        prepareLanguageServer(root, workspace);
    } catch (error) {
        if (error instanceof PlatformRootError) {
            void tellToOpenSettings(`RDCore: ${error.message}`);
            return;
        }
        throw error;
    }

    const serverOptions: ServerOptions = () => startServer(root, workspace);
    const clientOptions: LanguageClientOptions = {
        documentSelector: servedDocuments(),
        outputChannel: output,
        // the initialize request's rootUri and only workspace folder: the project folder, as --workspace says it.
        workspaceFolder: { uri: vscode.Uri.file(project.path), name: project.name, index: project.index },
        // a change of the section is said to the server, which then asks for it (workspace/configuration).
        synchronize: { configurationSection: SettingsSection },
        middleware: {
            workspace: {
                configuration: async (params, token, next) => {
                    const answered = await next(params, token);
                    if (!Array.isArray(answered)) {
                        return answered;
                    }

                    return params.items.map((item, index) => (item.section === SettingsSection ? settingsSetFor(item.scopeUri) : answered[index]));
                },
                // the settings are not sent with the notification (they would be every default too): the server asks for what is set.
                didChangeConfiguration: (_sections, next) => next(undefined),
            },
        },
    };

    client = new LanguageClient(ClientId, ClientName, serverOptions, clientOptions);
    client.onRequest(ListSettingValueMethod, (change: ListSettingValueParams) => listSettingValue(change));
    try {
        await client.start();
    } catch (error) {
        output.appendLine(`The language server did not start: ${(error as Error).message}`);
        void vscode.window.showErrorMessage(vscode.l10n.t("RDCore: the language server did not start: {0}", (error as Error).message));
        return;
    }

    try {
        // the platform's handshake says what the client expects of the server: to be asked to change a list.
        await client.sendRequest(PlatformInitializeMethod, PlatformInitializeParams);
    } catch (error) {
        // the server serves without it, and never asks the client to change a list.
        output.appendLine(`The platform handshake failed: ${(error as Error).message}`);
    }
}

// the language server listens on a pipe and the client connects to it (RDCore.SDK.Protocols RDCoreLanguageServerLaunch): VS Code's own pipe
// transport has the roles the other way around.
async function startServer(root: string, workspace: string): Promise<StreamInfo> {
    const launch = prepareLanguageServer(root, workspace, process.pid);
    output.appendLine(`Starting ${launch.executable} ${launch.args.join(" ")}`);
    const child = spawn(launch.executable, launch.args, { cwd: launch.cwd, env: launch.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    server = child;

    let ended: string | undefined;
    child.on("error", error => (ended = error.message));
    child.on("exit", (code, signal) => {
        ended = `exit code ${code ?? signal}`;
        output.appendLine(`The language server ended (${ended}).`);
        if (server === child) {
            server = undefined;
        }
    });
    child.stdout?.on("data", (data: Buffer) => output.append(data.toString()));
    child.stderr?.on("data", (data: Buffer) => output.append(data.toString()));

    const socket = await connectToPipe(launch.pipeName, { gone: () => ended });
    return { reader: socket, writer: socket };
}

async function stop(): Promise<void> {
    const current = client;
    client = undefined;
    if (current) {
        try {
            await current.stop(10_000);
        } catch (error) {
            output.appendLine(`The language server did not stop cleanly: ${(error as Error).message}`);
        }
    }

    // the server ends on exit, and with the client's process; one that is still there after a grace period is ended.
    const child = server;
    if (child && child.exitCode === null) {
        await new Promise<void>(resolve => {
            const timer = setTimeout(() => {
                child.kill();
                resolve();
            }, 5_000);
            child.once("exit", () => {
                clearTimeout(timer);
                resolve();
            });
        });
    }
}

async function restart(): Promise<void> {
    await stop();
    await start();
}

function uriOf(text: string): vscode.Uri {
    return client?.protocol2CodeConverter.asUri(text) ?? vscode.Uri.parse(text);
}

function positionOf(position: LspPosition): vscode.Position {
    return new vscode.Position(position.line, position.character);
}

function rangeOf(range: LspRange): vscode.Range {
    return new vscode.Range(positionOf(range.start), positionOf(range.end));
}

// rdcore.rename [uri, position]: VS Code's rename, at the position.
async function rename(uri: string, position: LspPosition): Promise<void> {
    const at = positionOf(position);
    await vscode.window.showTextDocument(uriOf(uri), { selection: new vscode.Range(at, at) });
    await vscode.commands.executeCommand("editor.action.rename");
}

// rdcore.showReferences [uri, position, locations]: the arguments of VS Code's editor.action.showReferences.
async function showReferences(uri: string, position: LspPosition, locations: LspLocation[]): Promise<void> {
    await vscode.commands.executeCommand(
        "editor.action.showReferences",
        uriOf(uri),
        positionOf(position),
        (locations ?? []).map(location => new vscode.Location(uriOf(location.uri), rangeOf(location.range))),
    );
}

// rdcore.goToLocation [uri, range]: the document, with the range selected.
async function goToLocation(uri: string, range: LspRange): Promise<void> {
    await vscode.window.showTextDocument(uriOf(uri), { selection: rangeOf(range) });
}

// what is set of the section for a document's folder, or for the workspace: never a default (setValuesOf).
function settingsSetFor(scopeUri: string | undefined): Record<string, unknown> {
    const scope = scopeUri ? uriOf(scopeUri) : undefined;
    return setValuesOf(vscode.workspace.getConfiguration(undefined, scope).inspect(SettingsSection), machineKeysOf(contributed));
}

// rdcore/settings/listValue: the change is made in the user's settings, or in those of the workspace the document is in (its folder's, in a
// workspace of several folders), as a change of the user's own; VS Code then says the settings changed.
async function listSettingValue(change: ListSettingValueParams): Promise<ListSettingValueResult> {
    const key = contributedKeyOf(change.key, contributed);
    if (!key) {
        return { applied: false, reason: vscode.l10n.t("The setting {0} is not one of VS Code's settings.", change.key) };
    }

    const document = change.document ? uriOf(change.document) : undefined;
    const folder = document ? vscode.workspace.getWorkspaceFolder(document) : undefined;
    let target = vscode.ConfigurationTarget.Global;
    if (change.scope === SettingScope.Workspace) {
        if (!vscode.workspace.workspaceFolders?.length) {
            return { applied: false, reason: vscode.l10n.t("No workspace is open to keep the setting {0} in.", change.key) };
        }

        target = folder && vscode.workspace.workspaceFile ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace;
    }

    const configuration = vscode.workspace.getConfiguration(undefined, folder?.uri);
    const inspected = configuration.inspect<string[]>(key);
    const list = target === vscode.ConfigurationTarget.Global ? inspected?.globalValue
        : target === vscode.ConfigurationTarget.Workspace ? inspected?.workspaceValue
        : inspected?.workspaceFolderValue;
    const changed = changedList(list, change.value, change.remove ?? false);
    if (changed) {
        try {
            await configuration.update(key, changed, target);
        } catch (error) {
            // VS Code says why it did not write the settings file, in its user's language.
            return { applied: false, reason: (error as Error).message };
        }
    }

    return { applied: true };
}

// the debug adapter is the language server's executable, started with --dap, speaking DAP over its standard input and output.
class DebugAdapterFactory implements vscode.DebugAdapterDescriptorFactory {
    createDebugAdapterDescriptor(session: vscode.DebugSession): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
        const root = platformRoot();
        const folders = session.workspaceFolder?.uri.scheme === "file"
            ? [{ path: session.workspaceFolder.uri.fsPath, name: session.workspaceFolder.name, index: session.workspaceFolder.index }]
            : workspaceFolders();
        const workspace = projectWorkspaceFolder(folders)?.path;
        if (!root) {
            throw new Error(vscode.l10n.t("rdcore.platformRoot is not set."));
        }
        // with no folder open, the adapter runs the file a launch names (DebugConfigurations), and nothing else.
        if (!workspace && !session.configuration.program) {
            throw new Error(vscode.l10n.t("Open the folder of an RDCore project (.rdproj) to debug it."));
        }

        const launch = prepareDebugAdapter(root, workspace);
        output.appendLine(`Starting the debug adapter: ${launch.executable} ${launch.args.join(" ")}`);
        return new vscode.DebugAdapterExecutable(launch.executable, launch.args, { cwd: launch.cwd, env: stringsOnly(launch.env) });
    }
}

function stringsOnly(env: NodeJS.ProcessEnv): Record<string, string> {
    return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

// F5 with no launch.json runs the program from its entry point. With no folder open, the program is the file in the editor, a project of its own.
class DebugConfigurations implements vscode.DebugConfigurationProvider {
    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration | undefined {
        if (!config.type && !config.request && !config.name) {
            config = { type: DebugAdapterId, request: "launch", name: vscode.l10n.t("Run the program (RDCore)") };
        }

        if (config.request !== "launch" || config.program || workspaceFolders().length > 0) {
            return config;
        }

        // a run reads its file: the text of an editor that is not saved in a file is not run.
        const document = vscode.window.activeTextEditor?.document;
        if (document?.uri.scheme !== "file") {
            void vscode.window.showErrorMessage(document?.isUntitled
                ? vscode.l10n.t("Save the file to run it.")
                : vscode.l10n.t("Open the folder of an RDCore project (.rdproj) to debug it."));
            return undefined;
        }

        // the launch argument that names the file the program starts in (RDCore.SDK.Protocols RDCoreDebugAdapterLaunch.ProgramArgument).
        return { ...config, program: document.uri.fsPath };
    }
}
