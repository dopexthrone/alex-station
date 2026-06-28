import {
  AlertCircle,
  BrainCircuit,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FileText,
  Folder,
  GitBranch,
  Globe2,
  KeyRound,
  Moon,
  Network,
  Play,
  Plus,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import { ChangeEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import {
  buildSearchQueries,
  applyAiAssistanceToTree,
  createDefaultState,
  evidenceFromSearch,
  exportTreeMarkdown,
  generateQrptTree,
  intentNeedsFreshContext,
  rebuildSemanticDag,
  uid,
} from "./qrpt";
import {
  deleteApiKey,
  listKeyProviders,
  loadStationState,
  runAiCompile,
  runWebSearch,
  saveApiKey,
  saveStationState,
} from "./storage";
import type { Project, QrptNode, QrptTree, StationState, WebSearchResponse } from "./types";

const depthCounts = {
  light: 2,
  balanced: 3,
  deep: 4,
};

function App() {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [station, setStation] = useState<StationState>(() => createDefaultState());
  const [intent, setIntent] = useState(
    "Build a reliable context-engineered prompt for turning fuzzy product ideas into implementation-ready agent tasks.",
  );
  const [selectedTreeId, setSelectedTreeId] = useState<string>("");
  const [selectedNodeId, setSelectedNodeId] = useState<string>("");
  const [keyInput, setKeyInput] = useState("");
  const [keyStatus, setKeyStatus] = useState<Record<string, boolean>>({});
  const [runStatus, setRunStatus] = useState("Ready");
  const [isRunning, setIsRunning] = useState(false);

  useEffect(() => {
    loadStationState().then((loaded) => {
      setStation(loaded);
      const latestTree = loaded.trees[0];
      if (latestTree) {
        setSelectedTreeId(latestTree.id);
        setSelectedNodeId(latestTree.finalNodeId || latestTree.nodes[0]?.id || "");
      }
    });
    listKeyProviders().then(setKeyStatus);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = station.settings.theme;
  }, [station.settings.theme]);

  const activeProject = useMemo(
    () => station.projects.find((project) => project.id === station.activeProjectId) || station.projects[0],
    [station.activeProjectId, station.projects],
  );
  const activeModel = useMemo(
    () =>
      station.modelProfiles.find((profile) => profile.id === station.activeModelProfileId) ||
      station.modelProfiles[0],
    [station.activeModelProfileId, station.modelProfiles],
  );
  const projectTrees = useMemo(
    () => station.trees.filter((tree) => tree.projectId === activeProject?.id),
    [activeProject?.id, station.trees],
  );
  const selectedTree = useMemo(
    () => station.trees.find((tree) => tree.id === selectedTreeId) || projectTrees[0],
    [projectTrees, selectedTreeId, station.trees],
  );
  const selectedNode = useMemo(() => {
    if (!selectedTree) return undefined;
    return (
      selectedTree.nodes.find((node) => node.id === selectedNodeId) ||
      selectedTree.nodes.find((node) => node.id === selectedTree.finalNodeId) ||
      selectedTree.nodes[0]
    );
  }, [selectedNodeId, selectedTree]);

  async function persist(next: StationState) {
    setStation(next);
    await saveStationState(next);
  }

  async function updateProject(projectPatch: Partial<Project>) {
    const updatedAt = new Date().toISOString();
    const next = {
      ...station,
      projects: station.projects.map((project) =>
        project.id === activeProject.id ? { ...project, ...projectPatch, updatedAt } : project,
      ),
    };
    await persist(next);
  }

  async function createProject() {
    const createdAt = new Date().toISOString();
    const project: Project = {
      id: uid("project"),
      name: "New Project",
      description: "Describe the local context, constraints, and agent targets for this project.",
      createdAt,
      updatedAt: createdAt,
    };
    await persist({
      ...station,
      projects: [project, ...station.projects],
      activeProjectId: project.id,
    });
    setSelectedTreeId("");
    setSelectedNodeId("");
  }

  async function deleteActiveProject() {
    if (station.projects.length === 1) return;
    const remaining = station.projects.filter((project) => project.id !== activeProject.id);
    await persist({
      ...station,
      projects: remaining,
      trees: station.trees.filter((tree) => tree.projectId !== activeProject.id),
      activeProjectId: remaining[0].id,
    });
    setSelectedTreeId("");
    setSelectedNodeId("");
  }

  async function runQrpt() {
    if (!intent.trim()) return;
    setIsRunning(true);
    setRunStatus("Parsing seed intent");
    const tempTreeId = uid("tree");
    const searchNeeded = station.settings.searchEnabled && intentNeedsFreshContext(intent);
    let responses: WebSearchResponse[] = [];

    if (searchNeeded) {
      const queries = buildSearchQueries(intent, activeProject).slice(0, depthCounts[station.settings.searchDepth]);
      const providers = station.settings.searchProvider === "both" ? ["brave", "openai"] : [station.settings.searchProvider];
      setRunStatus(`Retrieving fresh context with ${providers.join(" + ")}`);
      responses = await Promise.all(
        providers.flatMap((provider) =>
          queries.map((query) =>
            runWebSearch(provider, query, station.settings.searchDepth === "deep" ? 8 : 5, activeModel.model),
          ),
        ),
      );
    }

    setRunStatus("Expanding QRPT branches");
    const { evidence, runs } = evidenceFromSearch(tempTreeId, responses);
    let tree = generateQrptTree({
      intent,
      project: activeProject,
      modelProfile: activeModel,
      searchDepth: station.settings.searchDepth,
      freshness: station.settings.freshness,
      webSearchEnabled: station.settings.searchEnabled,
      evidence,
      searchRuns: searchNeeded
        ? runs
        : [
            {
              id: uid("search"),
              treeId: tempTreeId,
              provider: station.settings.searchProvider,
              query: "fresh context not required",
              searchType: "web",
              requestedAt: new Date().toISOString(),
              resultCount: 0,
              status: "skipped",
            },
          ],
    });

    if (station.settings.runMode !== "deterministic") {
      if (activeModel.provider === "openai") {
        setRunStatus(`Running ${station.settings.runMode.replace("_", " ")} with ${activeModel.model}`);
        const aiResponse = await runAiCompile({
          provider: "openai",
          model: activeModel.model,
          prompt: buildAiCompilePrompt(tree, station.settings.runMode),
          maxTokens: station.settings.runMode === "deep_compile" ? Math.max(activeModel.maxTokens, 5000) : activeModel.maxTokens,
          temperature: activeModel.temperature,
        });
        tree = applyAiAssistanceToTree(tree, aiResponse, station.settings.runMode);
        if (aiResponse.status !== "complete") {
          setRunStatus(`AI compile skipped: ${aiResponse.error || "provider unavailable"}`);
        }
      } else {
        setRunStatus("AI compile skipped: select an OpenAI model profile");
      }
    }

    const next = {
      ...station,
      trees: [tree, ...station.trees],
    };
    await persist(next);
    setSelectedTreeId(tree.id);
    setSelectedNodeId(tree.finalNodeId || tree.nodes[0]?.id || "");
    setRunStatus(tree.evidence.length ? "Finalized with fresh context" : searchNeeded ? "Finalized; search unavailable" : "Finalized");
    setIsRunning(false);
  }

  async function saveKey() {
    if (!keyInput.trim()) return;
    setRunStatus("Saving API key to local secure storage");
    try {
      await saveApiKey(station.settings.vaultProvider, keyInput.trim());
      setKeyInput("");
      const providers = await listKeyProviders();
      setKeyStatus(providers);
      setRunStatus("API key saved");
    } catch (error) {
      setRunStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function removeKey() {
    await deleteApiKey(station.settings.vaultProvider);
    setKeyStatus(await listKeyProviders());
    setRunStatus("API key removed");
  }

  async function deleteTree(treeId: string) {
    const nextTrees = station.trees.filter((tree) => tree.id !== treeId);
    await persist({ ...station, trees: nextTrees });
    const fallback = nextTrees.find((tree) => tree.projectId === activeProject.id);
    setSelectedTreeId(fallback?.id || "");
    setSelectedNodeId(fallback?.finalNodeId || fallback?.nodes[0]?.id || "");
  }

  function exportSelectedTree(format: "json" | "markdown") {
    if (!selectedTree) return;
    const text = format === "json" ? JSON.stringify(selectedTree, null, 2) : exportTreeMarkdown(selectedTree);
    const extension = format === "json" ? "json" : "md";
    downloadText(`${selectedTree.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.${extension}`, text);
  }

  async function importTree(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = JSON.parse(text) as QrptTree;
    const importedId = uid("tree");
    const imported = rebuildSemanticDag({
      ...parsed,
      id: importedId,
      projectId: activeProject.id,
      title: `${parsed.title} import`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nodes: parsed.nodes.map((node) => ({ ...node, treeId: importedId })),
      evidence: (parsed.evidence || []).map((source) => ({ ...source, treeId: importedId })),
      searchRuns: (parsed.searchRuns || []).map((run) => ({ ...run, treeId: importedId })),
    });
    await persist({ ...station, trees: [imported, ...station.trees] });
    setSelectedTreeId(imported.id);
    setSelectedNodeId(imported.finalNodeId || imported.nodes[0]?.id || "");
    event.currentTarget.value = "";
  }

  function updateSettings(patch: Partial<StationState["settings"]>) {
    persist({ ...station, settings: { ...station.settings, ...patch } });
  }

  function switchProject(projectId: string) {
    const tree = station.trees.find((candidate) => candidate.projectId === projectId);
    setStation({ ...station, activeProjectId: projectId });
    saveStationState({ ...station, activeProjectId: projectId });
    setSelectedTreeId(tree?.id || "");
    setSelectedNodeId(tree?.finalNodeId || tree?.nodes[0]?.id || "");
  }

  return (
    <main className="station-shell" data-theme={station.settings.theme}>
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark">
            <BrainCircuit size={20} />
          </div>
          <div>
            <h1>Alex Station</h1>
            <p>Local context compiler and agent workbench</p>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            className="icon-button theme-toggle"
            type="button"
            onClick={() => updateSettings({ theme: station.settings.theme === "dark" ? "light" : "dark" })}
            aria-label={station.settings.theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={station.settings.theme === "dark" ? "Light mode" : "Dark mode"}
          >
            {station.settings.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <label className="select-wrap">
            <Cpu size={16} />
            <select
              value={station.activeModelProfileId}
              onChange={(event) => persist({ ...station, activeModelProfileId: event.currentTarget.value })}
            >
              {station.modelProfiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.label} · {profile.model}
                </option>
              ))}
            </select>
          </label>
          <button className="primary-button" type="button" onClick={runQrpt} disabled={isRunning}>
            <Play size={16} />
            {isRunning ? "Compiling" : "Run QRPT"}
          </button>
        </div>
      </header>

      <section className="workspace-grid">
        <aside className="left-rail">
          <RailHeader icon={<Folder size={16} />} title="Projects" action={createProject} />
          <div className="project-list">
            {station.projects.map((project) => (
              <button
                className={`project-row ${project.id === activeProject.id ? "active" : ""}`}
                key={project.id}
                type="button"
                onClick={() => switchProject(project.id)}
              >
                <span>{project.name}</span>
                <small>{station.trees.filter((tree) => tree.projectId === project.id).length} trees</small>
              </button>
            ))}
          </div>

          <div className="rail-divider" />

          <RailHeader icon={<GitBranch size={16} />} title="QRPT Runs" />
          <div className="tree-list">
            {projectTrees.length === 0 ? (
              <p className="empty-note">No compiles yet.</p>
            ) : (
              projectTrees.map((tree) => (
                <div className={`tree-row ${tree.id === selectedTree?.id ? "active" : ""}`} key={tree.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTreeId(tree.id);
                      setSelectedNodeId(tree.finalNodeId || tree.nodes[0]?.id || "");
                    }}
                  >
                    <span>{tree.title}</span>
                    <small>{Math.round((tree.nodes.find((node) => node.id === tree.finalNodeId)?.score || 0) * 100)} score</small>
                  </button>
                  <button className="icon-button subtle" type="button" onClick={() => deleteTree(tree.id)} aria-label="Delete tree">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        <section className="main-workbench">
          <div className="project-editor">
            <input
              aria-label="Project name"
              value={activeProject.name}
              onChange={(event) => updateProject({ name: event.currentTarget.value })}
            />
            <button className="icon-button danger" type="button" onClick={deleteActiveProject} disabled={station.projects.length === 1}>
              <Trash2 size={15} />
            </button>
          </div>
          <textarea
            className="project-description"
            aria-label="Project description"
            value={activeProject.description}
            onChange={(event) => updateProject({ description: event.currentTarget.value })}
          />

          <section className="compiler-input">
            <div className="section-title">
              <BrainCircuit size={17} />
              <h2>Quantum Recursive Prompt Tree</h2>
              <span>{runStatus}</span>
            </div>
            <textarea
              className="intent-box"
              value={intent}
              onChange={(event) => setIntent(event.currentTarget.value)}
              aria-label="Vague intent prompt"
            />
            <div className="control-strip">
              <label>
                <Search size={15} />
                <input
                  type="checkbox"
                  checked={station.settings.searchEnabled}
                  onChange={(event) => updateSettings({ searchEnabled: event.currentTarget.checked })}
                />
                Fresh web context
              </label>
              <select
                value={station.settings.runMode}
                onChange={(event) => updateSettings({ runMode: event.currentTarget.value as StationState["settings"]["runMode"] })}
              >
                <option value="deterministic">Fast deterministic</option>
                <option value="ai_assisted">AI assisted</option>
                <option value="deep_compile">Deep compile</option>
              </select>
              <select
                value={station.settings.searchProvider}
                onChange={(event) =>
                  updateSettings({ searchProvider: event.currentTarget.value as StationState["settings"]["searchProvider"] })
                }
              >
                <option value="brave">Brave search</option>
                <option value="openai">OpenAI search</option>
                <option value="both">Brave + OpenAI</option>
              </select>
              <select
                value={station.settings.searchDepth}
                onChange={(event) => updateSettings({ searchDepth: event.currentTarget.value as StationState["settings"]["searchDepth"] })}
              >
                <option value="light">Light search</option>
                <option value="balanced">Balanced search</option>
                <option value="deep">Deep search</option>
              </select>
              <select
                value={station.settings.freshness}
                onChange={(event) => updateSettings({ freshness: event.currentTarget.value as StationState["settings"]["freshness"] })}
              >
                <option value="anytime">Anytime</option>
                <option value="year">Past year</option>
                <option value="month">Past month</option>
                <option value="week">Past week</option>
              </select>
            </div>
          </section>

          {selectedTree ? (
            <>
              <section className="tree-map">
                <div className="section-title">
                  <Network size={17} />
                  <h2>Compiled Tree</h2>
                  <span>
                    {selectedTree.nodes.length} tree · {selectedTree.semanticDag.nodes.length} DAG
                  </span>
                </div>
                <div className="node-lanes">
                  {[0, 1, 2, 3].map((depth) => (
                    <div className="node-lane" key={depth}>
                      <span className="lane-label">D{depth}</span>
                      {selectedTree.nodes
                        .filter((node) => node.depth === depth)
                        .map((node) => (
                          <NodeButton
                            key={node.id}
                            node={node}
                            active={node.id === selectedNode?.id}
                            onSelect={() => setSelectedNodeId(node.id)}
                          />
                        ))}
                    </div>
                  ))}
                </div>
              </section>

              <section className="final-output">
                <div className="section-title">
                  <FileText size={17} />
                  <h2>Final Compiled Prompt</h2>
                  <div className="export-actions">
                    <button className="icon-button" type="button" onClick={() => exportSelectedTree("markdown")} aria-label="Export Markdown">
                      <Download size={15} />
                    </button>
                    <button className="icon-button" type="button" onClick={() => exportSelectedTree("json")} aria-label="Export JSON">
                      <Database size={15} />
                    </button>
                    <button className="icon-button" type="button" onClick={() => importInputRef.current?.click()} aria-label="Import tree">
                      <Upload size={15} />
                    </button>
                    <input ref={importInputRef} className="hidden-input" type="file" accept=".json" onChange={importTree} />
                  </div>
                </div>
                <pre>{selectedTree.finalArtifacts?.compiledPrompt || "Run QRPT to generate a compiled prompt."}</pre>
              </section>
            </>
          ) : (
            <section className="empty-workbench">
              <BrainCircuit size={38} />
              <h2>Run QRPT to create the first prompt tree</h2>
              <p>The tree will auto-finalize, then keep every branch inspectable.</p>
            </section>
          )}
        </section>

        <aside className="right-panel">
          <section className="panel-section">
            <div className="section-title">
              <Settings size={17} />
              <h2>Node Inspector</h2>
            </div>
            {selectedNode ? <NodeInspector node={selectedNode} /> : <p className="empty-note">No node selected.</p>}
          </section>

          <section className="panel-section">
            <div className="section-title">
              <Network size={17} />
              <h2>Semantic DAG</h2>
            </div>
            {selectedTree ? (
              <div className="dag-stats">
                <div>
                  <strong>{selectedTree.semanticDag.nodes.length}</strong>
                  <span>nodes</span>
                </div>
                <div>
                  <strong>{selectedTree.semanticDag.edges.length}</strong>
                  <span>edges</span>
                </div>
                <div>
                  <strong>{selectedTree.semanticDag.acyclic ? "yes" : "no"}</strong>
                  <span>acyclic</span>
                </div>
              </div>
            ) : (
              <p className="empty-note">No DAG emitted yet.</p>
            )}
          </section>

          <section className="panel-section">
            <div className="section-title">
              <Globe2 size={17} />
              <h2>Fresh Context</h2>
            </div>
            <div className="evidence-list">
              {selectedTree?.evidence.length ? (
                selectedTree.evidence.slice(0, 5).map((source) => (
                  <a key={source.id} className="source-row" href={source.url} target="_blank">
                    <span>{source.title}</span>
                    <small>{source.domain}</small>
                  </a>
                ))
              ) : (
                <p className="empty-note">No sources attached.</p>
              )}
            </div>
          </section>

          <section className="panel-section">
            <div className="section-title">
              <KeyRound size={17} />
              <h2>Vault</h2>
            </div>
            <div className="vault-status">
              {keyStatus[station.settings.vaultProvider] ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
              <span>
                {keyStatus[station.settings.vaultProvider]
                  ? `${providerLabel(station.settings.vaultProvider)} key stored`
                  : `${providerLabel(station.settings.vaultProvider)} key missing`}
              </span>
            </div>
            <select
              className="vault-provider"
              value={station.settings.vaultProvider}
              onChange={(event) => updateSettings({ vaultProvider: event.currentTarget.value as StationState["settings"]["vaultProvider"] })}
            >
              <option value="brave">Brave Search</option>
              <option value="openai">OpenAI API</option>
            </select>
            <input
              className="key-input"
              type="password"
              value={keyInput}
              onChange={(event) => setKeyInput(event.currentTarget.value)}
              placeholder={`${providerLabel(station.settings.vaultProvider)} API key`}
            />
            <div className="button-row">
              <button type="button" onClick={saveKey}>
                <Save size={15} />
                Save
              </button>
              <button type="button" onClick={removeKey}>
                <Trash2 size={15} />
                Remove
              </button>
            </div>
            <p className="privacy-note">
              API keys are sent to the Rust side for OS keyring storage. Exports and project state keep only provider names.
            </p>
          </section>

          <section className="panel-section compact">
            <div className="system-pill">
              <ShieldCheck size={15} />
              <span>Local-first · source-available · traceable context</span>
            </div>
          </section>
        </aside>
      </section>
    </main>
  );
}

function RailHeader({ icon, title, action }: { icon: ReactNode; title: string; action?: () => void }) {
  return (
    <div className="rail-header">
      <div>
        {icon}
        <span>{title}</span>
      </div>
      {action ? (
        <button className="icon-button" type="button" onClick={action} aria-label={`Add ${title}`}>
          <Plus size={15} />
        </button>
      ) : null}
    </div>
  );
}

function NodeButton({ node, active, onSelect }: { node: QrptNode; active: boolean; onSelect: () => void }) {
  return (
    <button className={`node-button ${active ? "active" : ""} ${node.kind}`} type="button" onClick={onSelect}>
      <span>{node.title}</span>
      <small>{Math.round(node.score * 100)} · {node.kind}</small>
    </button>
  );
}

function NodeInspector({ node }: { node: QrptNode }) {
  return (
    <div className="node-inspector">
      <div className="score-ring">{Math.round(node.score * 100)}</div>
      <h3>{node.title}</h3>
      <p>{node.compiledIntent}</p>
      <dl>
        <dt>Status</dt>
        <dd>{node.status}</dd>
        <dt>Model</dt>
        <dd>{node.modelUsed}</dd>
        <dt>Visits</dt>
        <dd>{node.visitCount}</dd>
      </dl>
      <h4>Assumptions</h4>
      <ul>
        {node.assumptions.slice(0, 4).map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <h4>Validation</h4>
      <ul>
        {node.validationChecklist.slice(0, 4).map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default App;

function buildAiCompilePrompt(tree: QrptTree, runMode: StationState["settings"]["runMode"]) {
  const final = tree.finalArtifacts;
  return `You are QRPT's model-assisted finalization pass.

Run mode: ${runMode}

Preserve the user's intent, explicit assumptions, unresolved questions, context boundaries, validation checklist, and stop conditions. Improve the final handoff for actionability and semantic fidelity. Do not remove uncertainty. Do not invent private project facts.

Original intent:
${tree.intent}

Current compiled prompt:
${final?.compiledPrompt || "No final prompt available."}

Evidence titles:
${tree.evidence.map((source) => `- ${source.title} (${source.domain})`).join("\n") || "- none"}

Return a refined agent handoff in Markdown with concise sections.`;
}

function providerLabel(provider: string) {
  if (provider === "openai") return "OpenAI";
  if (provider === "brave") return "Brave";
  return provider;
}
