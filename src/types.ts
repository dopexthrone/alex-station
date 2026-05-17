export type SearchDepth = "light" | "balanced" | "deep";
export type FreshnessWindow = "anytime" | "year" | "month" | "week";
export type ThemeMode = "light" | "dark";
export type SearchProvider = "brave" | "openai" | "both";
export type VaultProvider = "brave" | "openai";
export type QrptRunMode = "deterministic" | "ai_assisted" | "deep_compile";
export type NodeKind = "root" | "interpretation" | "context" | "plan" | "handoff" | "critique" | "final";
export type NodeStatus = "draft" | "expanded" | "scored" | "finalized" | "rejected";

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModelProfile {
  id: string;
  label: string;
  provider: "ollama" | "openai" | "custom";
  baseUrl: string;
  model: string;
  role: "expand" | "critique" | "finalize" | "all";
  temperature: number;
  maxTokens: number;
  requiresKey: boolean;
}

export interface EvidenceSource {
  id: string;
  treeId: string;
  nodeId?: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  retrievedAt: string;
  publishedAt?: string;
  sourceType: "web" | "news" | "docs" | "diagnostic";
  relevanceScore: number;
  freshnessScore: number;
  authorityScore: number;
  summary: string;
  usedInFinal: boolean;
}

export interface SearchRun {
  id: string;
  treeId: string;
  provider: string;
  query: string;
  searchType: "web" | "news" | "docs" | "image" | "local_web";
  requestedAt: string;
  resultCount: number;
  status: "complete" | "failed" | "skipped";
  error?: string;
}

export interface ScoreBreakdown {
  clarity: number;
  specificity: number;
  contextCoverage: number;
  agentActionability: number;
  constraintCoverage: number;
  riskControl: number;
  tokenEfficiency: number;
  userIntentFidelity: number;
  evidenceCoverage: number;
}

export interface QrptNode {
  id: string;
  treeId: string;
  parentId?: string;
  depth: number;
  kind: NodeKind;
  title: string;
  promptText: string;
  compiledIntent: string;
  assumptions: string[];
  constraints: string[];
  missingContext: string[];
  contextGraph: ContextEdge[];
  artifactPlan: string[];
  agentHandoff: string;
  validationChecklist: string[];
  score: number;
  scoreBreakdown: ScoreBreakdown;
  visitCount: number;
  modelUsed: string;
  status: NodeStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ContextEdge {
  source: string;
  relation: "expresses" | "requires" | "constrains" | "depends_on" | "emits" | "validated_by";
  target: string;
  reason: string;
  evidence: string;
  status: "draft" | "active" | "conflict";
}

export interface SemanticDagNode {
  id: string;
  label: string;
  kind: "intent" | "qrpt_node" | "constraint" | "missing_context" | "artifact" | "evidence";
  sourceNodeId?: string;
  depth: number;
  status: "draft" | "active" | "finalized";
}

export interface SemanticDagEdge {
  id: string;
  source: string;
  target: string;
  relation: "expands_to" | "selects" | "requires" | "constrains" | "emits" | "supported_by";
  reason: string;
  evidence: string;
}

export interface SemanticDag {
  id: string;
  rootId: string;
  finalId: string;
  nodes: SemanticDagNode[];
  edges: SemanticDagEdge[];
  topologicalOrder: string[];
  acyclic: boolean;
}

export interface FinalArtifacts {
  compiledPrompt: string;
  contextCapsule: string;
  assumptions: string[];
  unresolvedQuestions: string[];
  executionChecklist: string[];
  selectedPath: string[];
  citations: EvidenceSource[];
  freshnessTimestamp?: string;
}

export interface QrptTree {
  id: string;
  projectId: string;
  title: string;
  intent: string;
  createdAt: string;
  updatedAt: string;
  status: "draft" | "running" | "finalized" | "failed";
  modelProfileId: string;
  webSearchEnabled: boolean;
  searchDepth: SearchDepth;
  freshness: FreshnessWindow;
  nodes: QrptNode[];
  finalNodeId?: string;
  finalArtifacts?: FinalArtifacts;
  semanticDag: SemanticDag;
  evidence: EvidenceSource[];
  searchRuns: SearchRun[];
}

export interface StationSettings {
  searchProvider: SearchProvider;
  vaultProvider: VaultProvider;
  runMode: QrptRunMode;
  searchEnabled: boolean;
  searchDepth: SearchDepth;
  freshness: FreshnessWindow;
  theme: ThemeMode;
}

export interface StationState {
  schemaVersion: 1;
  projects: Project[];
  activeProjectId: string;
  trees: QrptTree[];
  modelProfiles: ModelProfile[];
  activeModelProfileId: string;
  settings: StationSettings;
}

export interface WebSearchResult {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  published_at?: string;
}

export interface WebSearchResponse {
  status: "complete" | "failed" | "skipped";
  provider: string;
  query: string;
  results: WebSearchResult[];
  error?: string;
}

export interface AiCompileResponse {
  status: "complete" | "failed" | "skipped";
  provider: string;
  model: string;
  text: string;
  error?: string;
}
