import type {
  ContextEdge,
  EvidenceSource,
  FinalArtifacts,
  FreshnessWindow,
  AiCompileResponse,
  ModelProfile,
  Project,
  QrptRunMode,
  QrptNode,
  QrptTree,
  ScoreBreakdown,
  SemanticDag,
  SemanticDagEdge,
  SemanticDagNode,
  SearchDepth,
  SearchRun,
  StationState,
  WebSearchResponse,
} from "./types";

const now = () => new Date().toISOString();

export function uid(prefix: string) {
  const random = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

export function createDefaultState(): StationState {
  const createdAt = now();
  const projectId = uid("project");
  const localProfileId = uid("model");
  return {
    schemaVersion: 1,
    projects: [
      {
        id: projectId,
        name: "Personal Workspace",
        description: "Local-first context engineering, prompt compilation, and agent handoffs.",
        createdAt,
        updatedAt: createdAt,
      },
    ],
    activeProjectId: projectId,
    trees: [],
    modelProfiles: [
      {
        id: localProfileId,
        label: "Local Ollama",
        provider: "ollama",
        baseUrl: "http://localhost:11434",
        model: "qwen3-coder:30b",
        role: "all",
        temperature: 0.25,
        maxTokens: 3200,
        requiresKey: false,
      },
      {
        id: uid("model"),
        label: "OpenAI Frontier",
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5.5",
        role: "all",
        temperature: 0.2,
        maxTokens: 5000,
        requiresKey: true,
      },
    ],
    activeModelProfileId: localProfileId,
    settings: {
      searchProvider: "brave",
      vaultProvider: "brave",
      runMode: "deterministic",
      searchEnabled: true,
      searchDepth: "balanced",
      freshness: "month",
      theme: "dark",
    },
  };
}

export function normalizeState(input: unknown): StationState {
  const defaults = createDefaultState();
  if (!input || typeof input !== "object") return defaults;
  const state = input as Partial<StationState>;
  const projects = Array.isArray(state.projects) && state.projects.length > 0 ? state.projects : defaults.projects;
  const modelProfiles =
    Array.isArray(state.modelProfiles) && state.modelProfiles.length > 0 ? state.modelProfiles : defaults.modelProfiles;
  return {
    schemaVersion: 1,
    projects,
    activeProjectId: state.activeProjectId || projects[0].id,
    trees: Array.isArray(state.trees) ? state.trees.map((tree) => ensureSemanticDag(tree as QrptTree)) : [],
    modelProfiles,
    activeModelProfileId: state.activeModelProfileId || modelProfiles[0].id,
    settings: {
      searchProvider:
        state.settings?.searchProvider === "openai" || state.settings?.searchProvider === "both"
          ? state.settings.searchProvider
          : "brave",
      vaultProvider: state.settings?.vaultProvider === "openai" ? "openai" : "brave",
      runMode:
        state.settings?.runMode === "ai_assisted" || state.settings?.runMode === "deep_compile"
          ? state.settings.runMode
          : "deterministic",
      searchEnabled: state.settings?.searchEnabled ?? defaults.settings.searchEnabled,
      searchDepth: state.settings?.searchDepth || defaults.settings.searchDepth,
      freshness: state.settings?.freshness || defaults.settings.freshness,
      theme: state.settings?.theme || defaults.settings.theme,
    },
  };
}

export function buildSearchQueries(intent: string, project: Project): string[] {
  const cleanIntent = intent.trim().replace(/\s+/g, " ");
  const projectContext = project.description ? `${project.name} ${project.description}` : project.name;
  const base = cleanIntent.length > 140 ? cleanIntent.slice(0, 140) : cleanIntent;
  return Array.from(
    new Set([
      `${base} latest official documentation`,
      `${base} current best practices`,
      `${base} implementation examples 2026`,
      `${projectContext} ${base} risks constraints`,
    ]),
  ).slice(0, 4);
}

export function intentNeedsFreshContext(intent: string) {
  const text = intent.toLowerCase();
  return [
    "latest",
    "current",
    "today",
    "new",
    "recent",
    "api",
    "docs",
    "library",
    "model",
    "price",
    "law",
    "release",
    "version",
    "search",
    "fresh",
  ].some((word) => text.includes(word));
}

export function evidenceFromSearch(
  treeId: string,
  responses: WebSearchResponse[],
): { evidence: EvidenceSource[]; runs: SearchRun[] } {
  const requestedAt = now();
  const runs: SearchRun[] = responses.map((response) => ({
    id: uid("search"),
    treeId,
    provider: response.provider,
    query: response.query,
    searchType: "web",
    requestedAt,
    resultCount: response.results.length,
    status: response.status,
    error: response.error,
  }));

  const evidence: EvidenceSource[] = responses.flatMap((response) =>
    response.results.slice(0, 5).map((result, index) => ({
      id: uid("evidence"),
      treeId,
      title: result.title || result.domain || "Untitled source",
      url: result.url,
      domain: result.domain || safeDomain(result.url),
      snippet: result.snippet || "",
      retrievedAt: requestedAt,
      publishedAt: result.published_at,
      sourceType: "web",
      relevanceScore: Math.max(0.45, 0.95 - index * 0.08),
      freshnessScore: freshnessScore(result.published_at),
      authorityScore: authorityScore(result.url),
      summary: result.snippet || "Search result available for inspection.",
      usedInFinal: index < 2,
    })),
  );

  return { evidence, runs };
}

export function generateQrptTree(args: {
  intent: string;
  project: Project;
  modelProfile: ModelProfile;
  searchDepth: SearchDepth;
  freshness: FreshnessWindow;
  webSearchEnabled: boolean;
  evidence: EvidenceSource[];
  searchRuns: SearchRun[];
}): QrptTree {
  const treeId = uid("tree");
  const createdAt = now();
  const intent = args.intent.trim();
  const rootId = uid("node");
  const rootUnknowns = inferUnknowns(intent, args.webSearchEnabled, args.evidence.length);
  const rootNode = makeNode({
    id: rootId,
    treeId,
    parentId: undefined,
    depth: 0,
    kind: "root",
    title: "Seed intent",
    promptText: intent,
    compiledIntent: `Compile this intent into a reliable, actionable agent handoff for ${args.project.name}.`,
    assumptions: ["The user wants a practical output that can guide an AI tool or coding agent."],
    constraints: ["Preserve user intent.", "Expose assumptions.", "Do not hide unresolved ambiguity."],
    missingContext: rootUnknowns,
    modelUsed: args.modelProfile.model,
    scoreBreakdown: score({
      clarity: 0.38,
      specificity: 0.36,
      contextCoverage: args.evidence.length ? 0.6 : 0.42,
      agentActionability: 0.35,
      constraintCoverage: 0.52,
      riskControl: 0.48,
      tokenEfficiency: 0.7,
      userIntentFidelity: 0.84,
      evidenceCoverage: args.evidence.length ? 0.7 : 0.2,
    }),
    status: "expanded",
  });

  const branches = branchBlueprints(intent, args.evidence);
  const interpretationNodes = branches.map((branch, index) => {
    const evidenceBoost = args.evidence.length ? 0.1 : 0;
    return makeNode({
      id: uid("node"),
      treeId,
      parentId: rootId,
      depth: 1,
      kind: "interpretation",
      title: branch.title,
      promptText: branch.promptText,
      compiledIntent: branch.compiledIntent,
      assumptions: branch.assumptions,
      constraints: branch.constraints,
      missingContext: branch.missingContext,
      modelUsed: args.modelProfile.model,
      scoreBreakdown: score({
        clarity: 0.66 + index * 0.03,
        specificity: 0.58 + branch.specificityBonus,
        contextCoverage: 0.55 + evidenceBoost,
        agentActionability: 0.66 + branch.actionBonus,
        constraintCoverage: 0.62,
        riskControl: 0.55 + branch.riskBonus,
        tokenEfficiency: 0.68,
        userIntentFidelity: 0.72 + branch.fidelityBonus,
        evidenceCoverage: args.evidence.length ? 0.66 : 0.26,
      }),
      status: "scored",
    });
  });

  const bestInterpretations = [...interpretationNodes].sort((a, b) => b.score - a.score).slice(0, 2);
  const enrichedNodes = bestInterpretations.flatMap((node) => [
    makeEnrichedNode(treeId, node, "context", args.modelProfile.model, args.evidence),
    makeEnrichedNode(treeId, node, "handoff", args.modelProfile.model, args.evidence),
  ]);

  const finalistParent = [...enrichedNodes].sort((a, b) => b.score - a.score)[0] || interpretationNodes[0];
  const finalNode = makeFinalNode(treeId, finalistParent, args.modelProfile, args.evidence);
  const nodes = [rootNode, ...interpretationNodes, ...enrichedNodes, finalNode];
  const finalArtifacts = buildFinalArtifacts(finalNode, nodes, args.evidence);
  const evidence = args.evidence.map((source) => ({
    ...source,
    treeId,
    nodeId: finalNode.id,
    usedInFinal: source.usedInFinal,
  }));
  const semanticDag = buildSemanticDag(treeId, nodes, finalNode, evidence);

  return {
    id: treeId,
    projectId: args.project.id,
    title: titleFromIntent(intent),
    intent,
    createdAt,
    updatedAt: createdAt,
    status: "finalized",
    modelProfileId: args.modelProfile.id,
    webSearchEnabled: args.webSearchEnabled,
    searchDepth: args.searchDepth,
    freshness: args.freshness,
    nodes,
    finalNodeId: finalNode.id,
    finalArtifacts,
    semanticDag,
    evidence,
    searchRuns: args.searchRuns.map((run) => ({ ...run, treeId })),
  };
}

export function ensureSemanticDag(tree: QrptTree): QrptTree {
  if (tree.semanticDag?.nodes?.length && Array.isArray(tree.semanticDag.edges)) return tree;
  return rebuildSemanticDag(tree);
}

export function rebuildSemanticDag(tree: QrptTree): QrptTree {
  const fallbackFinalNode = tree.nodes.find((node) => node.id === tree.finalNodeId) || tree.nodes[tree.nodes.length - 1];
  if (!fallbackFinalNode) return tree;
  return {
    ...tree,
    semanticDag: buildSemanticDag(tree.id, tree.nodes, fallbackFinalNode, tree.evidence || []),
  };
}

export function applyAiAssistanceToTree(
  tree: QrptTree,
  aiResponse: AiCompileResponse,
  runMode: QrptRunMode,
): QrptTree {
  if (aiResponse.status !== "complete" || !aiResponse.text.trim() || !tree.finalNodeId || !tree.finalArtifacts) {
    return tree;
  }

  const updatedNodes = tree.nodes.map((node) => {
    if (node.id !== tree.finalNodeId) return node;
    const updatedScoreBreakdown = score({
      ...node.scoreBreakdown,
      clarity: node.scoreBreakdown.clarity + 0.04,
      specificity: node.scoreBreakdown.specificity + 0.04,
      agentActionability: node.scoreBreakdown.agentActionability + 0.04,
      riskControl: node.scoreBreakdown.riskControl + 0.02,
    });
    return {
      ...node,
      assumptions: [
        ...node.assumptions,
        `AI-assisted ${runMode.replace("_", " ")} pass completed with ${aiResponse.provider}:${aiResponse.model}.`,
      ],
      agentHandoff: aiResponse.text.trim(),
      scoreBreakdown: updatedScoreBreakdown,
      score: weightedScore(updatedScoreBreakdown),
      modelUsed: `${aiResponse.provider}:${aiResponse.model}`,
      updatedAt: now(),
    };
  });
  const finalNode = updatedNodes.find((node) => node.id === tree.finalNodeId);
  if (!finalNode) return tree;
  const compiledPrompt = `${tree.finalArtifacts.compiledPrompt}

AI-assisted synthesis (${aiResponse.provider}:${aiResponse.model}, ${runMode.replace("_", " ")}):
${aiResponse.text.trim()}`;
  const updatedTree = {
    ...tree,
    updatedAt: now(),
    nodes: updatedNodes,
    finalArtifacts: {
      ...tree.finalArtifacts,
      compiledPrompt,
      contextCapsule: `${tree.finalArtifacts.contextCapsule} AI-assisted synthesis was appended by ${aiResponse.provider}:${aiResponse.model}.`,
      assumptions: finalNode.assumptions,
    },
  };
  return rebuildSemanticDag(updatedTree);
}

export function exportTreeMarkdown(tree: QrptTree) {
  const final = tree.finalArtifacts;
  if (!final) return `# ${tree.title}\n\nNo final artifacts were generated.`;
  const citations = final.citations
    .map((source, index) => `${index + 1}. ${source.title} - ${source.url}`)
    .join("\n");
  return `# ${tree.title}

## Compiled Prompt
${final.compiledPrompt}

## Context Capsule
${final.contextCapsule}

## Assumptions
${final.assumptions.map((item) => `- ${item}`).join("\n")}

## Unresolved Questions
${final.unresolvedQuestions.map((item) => `- ${item}`).join("\n")}

## Execution Checklist
${final.executionChecklist.map((item) => `- ${item}`).join("\n")}

## Sources
${citations || "No web sources were used."}
`;
}

function makeEnrichedNode(
  treeId: string,
  parent: QrptNode,
  kind: "context" | "handoff",
  modelUsed: string,
  evidence: EvidenceSource[],
): QrptNode {
  const isHandoff = kind === "handoff";
  return makeNode({
    id: uid("node"),
    treeId,
    parentId: parent.id,
    depth: 2,
    kind,
    title: isHandoff ? `${parent.title}: agent handoff` : `${parent.title}: context graph`,
    promptText: parent.promptText,
    compiledIntent: isHandoff
      ? `Turn the selected interpretation into an implementation-ready handoff with boundaries and validation.`
      : `Convert the selected interpretation into scoped terms, dependencies, constraints, and evidence.`
      ,
    assumptions: [
      ...parent.assumptions,
      isHandoff
        ? "The final output should be directly usable by a coding or research agent."
        : "Context should be represented as traceable nodes and edges before final prompting.",
    ],
    constraints: [...parent.constraints, "Keep generated work bounded and inspectable."],
    missingContext: parent.missingContext.slice(0, isHandoff ? 2 : 4),
    modelUsed,
    scoreBreakdown: score({
      clarity: parent.scoreBreakdown.clarity + 0.1,
      specificity: parent.scoreBreakdown.specificity + 0.12,
      contextCoverage: parent.scoreBreakdown.contextCoverage + (isHandoff ? 0.08 : 0.16),
      agentActionability: parent.scoreBreakdown.agentActionability + (isHandoff ? 0.18 : 0.08),
      constraintCoverage: parent.scoreBreakdown.constraintCoverage + 0.1,
      riskControl: parent.scoreBreakdown.riskControl + 0.08,
      tokenEfficiency: parent.scoreBreakdown.tokenEfficiency - 0.02,
      userIntentFidelity: parent.scoreBreakdown.userIntentFidelity + 0.06,
      evidenceCoverage: evidence.length ? parent.scoreBreakdown.evidenceCoverage + 0.12 : 0.28,
    }),
    status: "scored",
  });
}

function makeFinalNode(
  treeId: string,
  parent: QrptNode,
  modelProfile: ModelProfile,
  evidence: EvidenceSource[],
): QrptNode {
  return makeNode({
    id: uid("node"),
    treeId,
    parentId: parent.id,
    depth: 3,
    kind: "final",
    title: "Auto-finalized compiled handoff",
    promptText: parent.promptText,
    compiledIntent: "Use the selected path to produce one reliable context-engineered prompt package.",
    assumptions: [
      ...parent.assumptions,
      "Auto-finalization selected the highest scoring path; the path remains inspectable.",
    ],
    constraints: [
      ...parent.constraints,
      "Final output must include assumptions, unresolved questions, stop conditions, and validation checks.",
    ],
    missingContext: parent.missingContext,
    modelUsed: modelProfile.model,
    scoreBreakdown: score({
      clarity: 0.88,
      specificity: 0.86,
      contextCoverage: evidence.length ? 0.84 : 0.66,
      agentActionability: 0.92,
      constraintCoverage: 0.86,
      riskControl: 0.82,
      tokenEfficiency: 0.78,
      userIntentFidelity: 0.9,
      evidenceCoverage: evidence.length ? 0.82 : 0.3,
    }),
    status: "finalized",
  });
}

function makeNode(args: {
  id: string;
  treeId: string;
  parentId?: string;
  depth: number;
  kind: QrptNode["kind"];
  title: string;
  promptText: string;
  compiledIntent: string;
  assumptions: string[];
  constraints: string[];
  missingContext: string[];
  modelUsed: string;
  scoreBreakdown: ScoreBreakdown;
  status: QrptNode["status"];
}): QrptNode {
  const createdAt = now();
  const contextGraph = buildContextGraph(args.title, args.compiledIntent, args.constraints, args.missingContext);
  const artifactPlan = [
    "Compiled agent prompt",
    "Context capsule",
    "Assumption ledger",
    "Validation checklist",
    "Traceable QRPT path",
  ];
  return {
    id: args.id,
    treeId: args.treeId,
    parentId: args.parentId,
    depth: args.depth,
    kind: args.kind,
    title: args.title,
    promptText: args.promptText,
    compiledIntent: args.compiledIntent,
    assumptions: args.assumptions,
    constraints: args.constraints,
    missingContext: args.missingContext,
    contextGraph,
    artifactPlan,
    agentHandoff: buildAgentHandoff(args.compiledIntent, args.assumptions, args.constraints, args.missingContext),
    validationChecklist: validationChecklist(args.missingContext),
    score: weightedScore(args.scoreBreakdown),
    scoreBreakdown: args.scoreBreakdown,
    visitCount: Math.max(1, 6 - args.depth),
    modelUsed: args.modelUsed,
    status: args.status,
    createdAt,
    updatedAt: createdAt,
  };
}

function branchBlueprints(intent: string, evidence: EvidenceSource[]) {
  const hasEvidence = evidence.length > 0;
  const inferredUnknowns = inferUnknowns(intent, hasEvidence, evidence.length);
  const preserveFreshGap = (items: string[]) => {
    const freshGap = inferredUnknowns.find((item) => item.toLowerCase().startsWith("fresh external context"));
    const combined = freshGap ? [freshGap, ...items] : items;
    return Array.from(new Set(combined));
  };
  return [
    {
      title: "Direct agent handoff",
      promptText: `Convert this request into the shortest reliable agent handoff: ${intent}`,
      compiledIntent: "Produce a concrete task brief that another AI agent can execute without guessing the main objective.",
      assumptions: ["The intent is already directionally correct.", "The main value is reducing ambiguity before execution."],
      constraints: ["Keep scope tight.", "Prefer immediately testable outputs."],
      missingContext: preserveFreshGap(inferredUnknowns).slice(0, 3),
      specificityBonus: 0.1,
      actionBonus: 0.14,
      riskBonus: 0.04,
      fidelityBonus: 0.12,
    },
    {
      title: "Context recovery path",
      promptText: `Recover missing project context before execution: ${intent}`,
      compiledIntent: "Identify the project facts, files, decisions, and constraints an agent needs before acting.",
      assumptions: ["The vague prompt may hide important local project context."],
      constraints: ["Do not invent unavailable project facts.", "Mark uncertain context explicitly."],
      missingContext: preserveFreshGap(inferredUnknowns),
      specificityBonus: 0.06,
      actionBonus: 0.04,
      riskBonus: 0.16,
      fidelityBonus: 0.08,
    },
    {
      title: "Risk-constrained compile",
      promptText: `Compile safely with explicit boundaries and failure modes: ${intent}`,
      compiledIntent: "Produce a safe execution prompt with permissions, stop conditions, and validation requirements.",
      assumptions: ["The task may touch files, credentials, external tools, or current facts."],
      constraints: ["No hidden destructive actions.", "No secret leakage.", "Validate current facts before relying on them."],
      missingContext: preserveFreshGap([
        "What actions are allowed?",
        "What must remain private?",
        ...inferredUnknowns.slice(0, 2),
      ]),
      specificityBonus: 0.08,
      actionBonus: 0.08,
      riskBonus: 0.2,
      fidelityBonus: 0.06,
    },
    {
      title: "System-building interpretation",
      promptText: `Treat this as a reusable workflow or tool capability: ${intent}`,
      compiledIntent: "Transform the intent into a repeatable context-engineering workflow, not just a one-off answer.",
      assumptions: ["The user is building a longer-lived personal AI workspace."],
      constraints: ["Separate durable system design from immediate task execution."],
      missingContext: preserveFreshGap([
        "Which outputs should become reusable templates?",
        "Which model/tool targets matter most?",
        ...inferredUnknowns.slice(0, 2),
      ]),
      specificityBonus: 0.04,
      actionBonus: 0.1,
      riskBonus: 0.08,
      fidelityBonus: 0.04,
    },
  ];
}

function buildFinalArtifacts(finalNode: QrptNode, nodes: QrptNode[], evidence: EvidenceSource[]): FinalArtifacts {
  const selectedPath = pathToRoot(finalNode, nodes).map((node) => node.id);
  const citations = evidence.filter((source) => source.usedInFinal).slice(0, 6);
  const sourceBlock = citations.length
    ? `\n\nFresh evidence to consider:\n${citations.map((source, index) => `${index + 1}. ${source.title} (${source.domain}) - ${source.summary}`).join("\n")}`
    : "\n\nFresh evidence: unavailable or not required for this compile.";

  const compiledPrompt = `You are an expert context-engineering agent. Transform the user's intent into a bounded, executable plan.

User intent:
${finalNode.promptText}

Compiled interpretation:
${finalNode.compiledIntent}

Context boundaries:
${finalNode.constraints.map((item) => `- ${item}`).join("\n")}

Assumptions:
${finalNode.assumptions.map((item) => `- ${item}`).join("\n")}

Unresolved context:
${finalNode.missingContext.map((item) => `- ${item}`).join("\n")}

Required output:
- concise goal statement
- implementation or research plan
- exact first action
- validation checklist
- stop conditions
- risks and rollback notes${sourceBlock}`;

  return {
    compiledPrompt,
    contextCapsule: `QRPT selected "${finalNode.title}" with score ${Math.round(finalNode.score * 100)}. The prompt is optimized for actionable agent handoff, traceable assumptions, and bounded execution.`,
    assumptions: finalNode.assumptions,
    unresolvedQuestions: finalNode.missingContext,
    executionChecklist: finalNode.validationChecklist,
    selectedPath,
    citations,
    freshnessTimestamp: evidence.length ? evidence[0].retrievedAt : undefined,
  };
}

function buildAgentHandoff(compiledIntent: string, assumptions: string[], constraints: string[], missingContext: string[]) {
  return [
    `Goal: ${compiledIntent}`,
    `Assumptions: ${assumptions.join("; ")}`,
    `Constraints: ${constraints.join("; ")}`,
    `Before acting, resolve or label: ${missingContext.join("; ") || "no major gaps detected"}`,
  ].join("\n");
}

function buildContextGraph(title: string, intent: string, constraints: string[], gaps: string[]): ContextEdge[] {
  const safeTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const base = `node.${safeTitle || "qrpt"}`;
  const edges: ContextEdge[] = [
    {
      source: "intent.seed",
      relation: "expresses",
      target: base,
      reason: intent,
      evidence: "user intent and QRPT compile pass",
      status: "active",
    },
    {
      source: base,
      relation: "emits",
      target: "artifact.agent_handoff",
      reason: "QRPT v1 optimizes for actionable agent handoff.",
      evidence: "selected QRPT optimizer",
      status: "active",
    },
  ];
  constraints.slice(0, 3).forEach((constraint, index) => {
    edges.push({
      source: `constraint.${index + 1}`,
      relation: "constrains",
      target: base,
      reason: constraint,
      evidence: "node constraint ledger",
      status: "active",
    });
  });
  gaps.slice(0, 2).forEach((gap, index) => {
    edges.push({
      source: base,
      relation: "requires",
      target: `missing_context.${index + 1}`,
      reason: gap,
      evidence: "node missing-context ledger",
      status: "draft",
    });
  });
  return edges;
}

function buildSemanticDag(treeId: string, nodes: QrptNode[], finalNode: QrptNode, evidence: EvidenceSource[]): SemanticDag {
  const root = nodes.find((node) => node.depth === 0) || nodes[0];
  const dagNodes = new Map<string, SemanticDagNode>();
  const dagEdges = new Map<string, SemanticDagEdge>();

  const addNode = (node: SemanticDagNode) => {
    if (!dagNodes.has(node.id)) dagNodes.set(node.id, node);
  };
  const addEdge = (edge: Omit<SemanticDagEdge, "id">) => {
    const id = `${edge.source}->${edge.relation}->${edge.target}`;
    if (!dagEdges.has(id)) dagEdges.set(id, { id, ...edge });
  };

  addNode({
    id: "intent.seed",
    label: "Seed intent",
    kind: "intent",
    depth: 0,
    status: "active",
  });

  nodes.forEach((node) => {
    const dagNodeId = dagNodeIdFor(node.id);
    addNode({
      id: dagNodeId,
      label: node.title,
      kind: "qrpt_node",
      sourceNodeId: node.id,
      depth: node.depth + 1,
      status: node.status === "finalized" ? "finalized" : "active",
    });
    if (!node.parentId) {
      addEdge({
        source: "intent.seed",
        target: dagNodeId,
        relation: "expands_to",
        reason: "The root QRPT node compiles the seed intent.",
        evidence: "QRPT root node",
      });
    } else {
      addEdge({
        source: dagNodeIdFor(node.parentId),
        target: dagNodeId,
        relation: "expands_to",
        reason: "QRPT expansion selected a child semantic state.",
        evidence: "QRPT parent relation",
      });
    }

    node.constraints.slice(0, 3).forEach((constraint, index) => {
      const constraintId = `constraint.${node.id}.${index + 1}`;
      addNode({
        id: constraintId,
        label: constraint,
        kind: "constraint",
        sourceNodeId: node.id,
        depth: node.depth + 2,
        status: "active",
      });
      addEdge({
        source: dagNodeId,
        target: constraintId,
        relation: "constrains",
        reason: constraint,
        evidence: "node constraint ledger",
      });
    });

    node.missingContext.slice(0, 2).forEach((gap, index) => {
      const gapId = `missing_context.${node.id}.${index + 1}`;
      addNode({
        id: gapId,
        label: gap,
        kind: "missing_context",
        sourceNodeId: node.id,
        depth: node.depth + 2,
        status: "draft",
      });
      addEdge({
        source: dagNodeId,
        target: gapId,
        relation: "requires",
        reason: gap,
        evidence: "node missing-context ledger",
      });
    });
  });

  const finalDagId = dagNodeIdFor(finalNode.id);
  ["artifact.compiled_prompt", "artifact.context_capsule", "artifact.validation_checklist"].forEach((artifactId) => {
    addNode({
      id: artifactId,
      label: artifactId.replace("artifact.", "").replace("_", " "),
      kind: "artifact",
      sourceNodeId: finalNode.id,
      depth: finalNode.depth + 2,
      status: "finalized",
    });
    addEdge({
      source: finalDagId,
      target: artifactId,
      relation: "emits",
      reason: "The finalized QRPT node emits an operational handoff artifact.",
      evidence: "final artifacts",
    });
  });

  evidence
    .filter((source) => source.usedInFinal)
    .slice(0, 6)
    .forEach((source, index) => {
      const evidenceId = `evidence.${index + 1}`;
      addNode({
        id: evidenceId,
        label: source.title,
        kind: "evidence",
        sourceNodeId: finalNode.id,
        depth: finalNode.depth + 2,
        status: "active",
      });
      addEdge({
        source: finalDagId,
        target: evidenceId,
        relation: "supported_by",
        reason: source.summary,
        evidence: source.url,
      });
    });

  const dag = {
    id: `dag.${treeId}`,
    rootId: root ? dagNodeIdFor(root.id) : "intent.seed",
    finalId: finalDagId,
    nodes: Array.from(dagNodes.values()),
    edges: Array.from(dagEdges.values()),
    topologicalOrder: [] as string[],
    acyclic: false,
  };
  const order = topologicalSort(dag.nodes, dag.edges);
  return {
    ...dag,
    topologicalOrder: order,
    acyclic: order.length === dag.nodes.length,
  };
}

function dagNodeIdFor(nodeId: string) {
  return `qrpt.${nodeId}`;
}

function topologicalSort(nodes: SemanticDagNode[], edges: SemanticDagEdge[]) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  nodes.forEach((node) => {
    incoming.set(node.id, 0);
    outgoing.set(node.id, []);
  });
  edges.forEach((edge) => {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return;
    incoming.set(edge.target, (incoming.get(edge.target) || 0) + 1);
    outgoing.get(edge.source)?.push(edge.target);
  });

  const queue = nodes.filter((node) => incoming.get(node.id) === 0).map((node) => node.id);
  const order: string[] = [];
  while (queue.length) {
    const nodeId = queue.shift()!;
    order.push(nodeId);
    for (const target of outgoing.get(nodeId) || []) {
      incoming.set(target, (incoming.get(target) || 0) - 1);
      if (incoming.get(target) === 0) queue.push(target);
    }
  }
  return order;
}

function validationChecklist(gaps: string[]) {
  return [
    "Confirm the goal is stated in one sentence.",
    "Confirm assumptions are explicit and not disguised as facts.",
    "Confirm all current-world claims have evidence or are marked unverified.",
    "Confirm the first action is concrete enough for an agent to execute.",
    "Confirm stop conditions are present before destructive or external actions.",
    ...(gaps.length ? ["Resolve or label each unresolved context gap before final execution."] : []),
  ];
}

function inferUnknowns(intent: string, webEnabled: boolean, evidenceCount: number) {
  const gaps = [
    "What exact artifact should the agent produce first?",
    "Which files, projects, or tools are in scope?",
    "What permission boundaries should the agent obey?",
  ];
  if (intentNeedsFreshContext(intent) && (!webEnabled || evidenceCount === 0)) {
    gaps.unshift("Fresh external context is needed but no verified search evidence is attached yet.");
  }
  if (intent.length < 120) gaps.push("The prompt is short, so success criteria may be under-specified.");
  return gaps;
}

function score(input: ScoreBreakdown): ScoreBreakdown {
  const clamp = (value: number) => Math.max(0, Math.min(1, Number(value.toFixed(3))));
  return {
    clarity: clamp(input.clarity),
    specificity: clamp(input.specificity),
    contextCoverage: clamp(input.contextCoverage),
    agentActionability: clamp(input.agentActionability),
    constraintCoverage: clamp(input.constraintCoverage),
    riskControl: clamp(input.riskControl),
    tokenEfficiency: clamp(input.tokenEfficiency),
    userIntentFidelity: clamp(input.userIntentFidelity),
    evidenceCoverage: clamp(input.evidenceCoverage),
  };
}

function weightedScore(scoreBreakdown: ScoreBreakdown) {
  const weighted =
    scoreBreakdown.clarity * 0.12 +
    scoreBreakdown.specificity * 0.12 +
    scoreBreakdown.contextCoverage * 0.12 +
    scoreBreakdown.agentActionability * 0.18 +
    scoreBreakdown.constraintCoverage * 0.1 +
    scoreBreakdown.riskControl * 0.12 +
    scoreBreakdown.tokenEfficiency * 0.08 +
    scoreBreakdown.userIntentFidelity * 0.12 +
    scoreBreakdown.evidenceCoverage * 0.04;
  return Math.max(0, Math.min(1, Number(weighted.toFixed(3))));
}

function pathToRoot(node: QrptNode, nodes: QrptNode[]) {
  const byId = new Map(nodes.map((candidate) => [candidate.id, candidate]));
  const path = [node];
  let current = node;
  while (current.parentId && byId.has(current.parentId)) {
    current = byId.get(current.parentId)!;
    path.unshift(current);
  }
  return path;
}

function titleFromIntent(intent: string) {
  const title = intent.replace(/\s+/g, " ").trim().slice(0, 62);
  return title || "Untitled QRPT Compile";
}

function safeDomain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}

function freshnessScore(publishedAt?: string) {
  if (!publishedAt) return 0.55;
  const published = Date.parse(publishedAt);
  if (Number.isNaN(published)) return 0.55;
  const ageDays = Math.max(0, (Date.now() - published) / 86_400_000);
  if (ageDays < 7) return 0.95;
  if (ageDays < 31) return 0.82;
  if (ageDays < 365) return 0.68;
  return 0.42;
}

function authorityScore(url: string) {
  const domain = safeDomain(url);
  if (domain.endsWith(".gov") || domain.endsWith(".edu")) return 0.9;
  if (domain.includes("docs.") || domain.includes("developer") || domain.includes("github.com")) return 0.78;
  return 0.62;
}
