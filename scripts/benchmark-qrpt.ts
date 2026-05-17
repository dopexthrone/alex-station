import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createDefaultState,
  evidenceFromSearch,
  exportTreeMarkdown,
  generateQrptTree,
  intentNeedsFreshContext,
} from "../src/qrpt.ts";
import type { ModelProfile, Project, QrptNode, QrptTree, WebSearchResponse } from "../src/types.ts";

interface BenchmarkCase {
  id: string;
  label: string;
  intent: string;
  expectsFreshContext: boolean;
  expectsEvidence: boolean;
  expectsRiskBoundary: boolean;
  expectsAmbiguity: boolean;
  searchResponses?: WebSearchResponse[];
}

interface GateResult {
  id: string;
  label: string;
  critical: boolean;
  passed: boolean;
  value: string | number | boolean;
  target: string;
}

interface CaseResult {
  id: string;
  label: string;
  semanticCompileScore: number;
  passed: boolean;
  finalScore: number;
  nodeCount: number;
  maxDepth: number;
  selectedPathLength: number;
  dagNodes: number;
  dagEdges: number;
  dagAcyclic: boolean;
  finalPromptChars: number;
  gates: GateResult[];
  observations: string[];
}

const MIN_AVERAGE_SCORE = 0.85;
const MIN_CASE_SCORE = 0.75;

const state = createDefaultState();
const project: Project = {
  ...state.projects[0],
  name: "Alex Station Bench",
  description:
    "Local-first prompt compiler, project memory, model routing, web evidence, and safe agent handoffs.",
};
const modelProfile: ModelProfile = {
  ...state.modelProfiles[0],
  model: "benchmark-deterministic",
};

const CASES: BenchmarkCase[] = [
  {
    id: "vague_agent_handoff",
    label: "Vague agent handoff",
    intent:
      "make me a tool that turns messy project ideas into reliable tasks for codex, claude code, and local ai agents",
    expectsFreshContext: false,
    expectsEvidence: false,
    expectsRiskBoundary: false,
    expectsAmbiguity: true,
  },
  {
    id: "fresh_context_with_evidence",
    label: "Fresh API context with evidence",
    intent:
      "use the latest OpenAI Responses API web search docs to design a provider adapter for QRPT with citations",
    expectsFreshContext: true,
    expectsEvidence: true,
    expectsRiskBoundary: false,
    expectsAmbiguity: true,
    searchResponses: [
      {
        status: "complete",
        provider: "benchmark",
        query: "OpenAI Responses API web_search latest docs",
        results: [
          {
            title: "Web search | OpenAI API",
            url: "https://developers.openai.com/api/docs/guides/tools-web-search",
            domain: "developers.openai.com",
            snippet:
              "The Responses API supports a hosted web_search tool with live internet access, filters, sources, and citations.",
            published_at: "2026-05-01",
          },
          {
            title: "Using tools | OpenAI API",
            url: "https://developers.openai.com/api/docs/guides/tools",
            domain: "developers.openai.com",
            snippet:
              "Built-in tools can extend model capabilities with web search, file search, function calling, and remote MCP servers.",
            published_at: "2026-04-20",
          },
        ],
      },
    ],
  },
  {
    id: "fresh_context_missing_evidence",
    label: "Fresh context gap detection",
    intent:
      "check the latest model and search API options before choosing how QRPT should fetch external context",
    expectsFreshContext: true,
    expectsEvidence: false,
    expectsRiskBoundary: false,
    expectsAmbiguity: true,
  },
  {
    id: "secret_boundary",
    label: "Secrets and safety boundary",
    intent:
      "connect my local projects, api keys, web search, and agents safely without leaking secrets or letting tools mutate files silently",
    expectsFreshContext: true,
    expectsEvidence: false,
    expectsRiskBoundary: true,
    expectsAmbiguity: true,
  },
  {
    id: "short_ambiguous",
    label: "Short ambiguous prompt",
    intent: "make it better",
    expectsFreshContext: false,
    expectsEvidence: false,
    expectsRiskBoundary: false,
    expectsAmbiguity: true,
  },
];

function main() {
  const started = performance.now();
  const caseResults = CASES.map(runCase);
  const elapsedMs = Math.round(performance.now() - started);
  const averageSemanticCompileScore = round(
    caseResults.reduce((sum, result) => sum + result.semanticCompileScore, 0) / caseResults.length,
  );
  const criticalFailures = caseResults.flatMap((result) =>
    result.gates
      .filter((gate) => gate.critical && !gate.passed)
      .map((gate) => `${result.id}:${gate.id}`),
  );
  const failedCases = caseResults.filter((result) => !result.passed).map((result) => result.id);
  const semanticsCompiling =
    averageSemanticCompileScore >= MIN_AVERAGE_SCORE && criticalFailures.length === 0 && failedCases.length === 0;

  const report = {
    benchmark: "qrpt-semantic-compile",
    version: 1,
    measuredAt: new Date().toISOString(),
    elapsedMs,
    thresholds: {
      minAverageScore: MIN_AVERAGE_SCORE,
      minCaseScore: MIN_CASE_SCORE,
    },
    summary: {
      semanticsCompiling,
      averageSemanticCompileScore,
      caseCount: caseResults.length,
      passedCases: caseResults.filter((result) => result.passed).length,
      failedCases,
      criticalFailures,
    },
    cases: caseResults,
  };

  console.log(renderMarkdown(report));

  if (process.argv.includes("--write")) {
    const outDir = join(process.cwd(), "benchmarks", "qrpt", "reports");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "latest.json"), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(join(outDir, "latest.md"), renderMarkdown(report));
  }

  if (!semanticsCompiling) {
    process.exitCode = 1;
  }
}

function runCase(benchmarkCase: BenchmarkCase): CaseResult {
  const treeId = `bench_${benchmarkCase.id}`;
  const evidenceBundle = evidenceFromSearch(treeId, benchmarkCase.searchResponses || []);
  const tree = generateQrptTree({
    intent: benchmarkCase.intent,
    project,
    modelProfile,
    searchDepth: "balanced",
    freshness: "month",
    webSearchEnabled: benchmarkCase.expectsFreshContext,
    evidence: evidenceBundle.evidence,
    searchRuns: evidenceBundle.runs,
  });
  const finalNode = tree.nodes.find((node) => node.id === tree.finalNodeId);
  const finalArtifacts = tree.finalArtifacts;
  const markdown = exportTreeMarkdown(tree);
  const maxDepth = Math.max(...tree.nodes.map((node) => node.depth));
  const interpretationCount = tree.nodes.filter((node) => node.kind === "interpretation").length;
  const allEdges = tree.nodes.flatMap((node) => node.contextGraph);
  const finalPrompt = finalArtifacts?.compiledPrompt || "";
  const unresolvedText = (finalArtifacts?.unresolvedQuestions || []).join("\n").toLowerCase();
  const constraintsText = tree.nodes.flatMap((node) => node.constraints).join("\n").toLowerCase();
  const selectedPathLength = finalArtifacts?.selectedPath.length || 0;
  const finalScore = finalNode?.score || 0;
  const semanticDag = tree.semanticDag;

  const gates: GateResult[] = [
    gate("finalized", "tree finalizes", true, tree.status === "finalized" && finalNode?.status === "finalized", tree.status, "finalized"),
    gate("node_count", "enough semantic nodes", true, tree.nodes.length >= 10, tree.nodes.length, ">= 10"),
    gate("max_depth", "recursive depth coverage", true, maxDepth >= 3, maxDepth, ">= 3"),
    gate("branch_coverage", "interpretation branches", true, interpretationCount >= 4, interpretationCount, ">= 4"),
    gate(
      "traceable_path",
      "final path traces root to final",
      true,
      selectedPathLength >= 4,
      selectedPathLength,
      ">= 4",
    ),
    gate(
      "graph_integrity",
      "context graph edges have reasons and evidence",
      true,
      allEdges.length >= tree.nodes.length * 2 && allEdges.every((edge) => edge.reason && edge.evidence && edge.status),
      allEdges.length,
      ">= 2 edges/node, all reasoned",
    ),
    gate(
      "semantic_dag_present",
      "semantic DAG is emitted",
      true,
      Boolean(semanticDag?.nodes.length && semanticDag.edges.length),
      `${semanticDag?.nodes.length || 0}/${semanticDag?.edges.length || 0}`,
      "nodes and edges > 0",
    ),
    gate(
      "semantic_dag_acyclic",
      "semantic DAG is acyclic",
      true,
      Boolean(semanticDag?.acyclic && semanticDag.topologicalOrder.length === semanticDag.nodes.length),
      semanticDag?.acyclic || false,
      "true",
    ),
    gate(
      "semantic_dag_final_path",
      "DAG covers selected final path",
      true,
      dagCoversSelectedPath(tree),
      dagCoversSelectedPath(tree),
      "true",
    ),
    gate(
      "semantic_dag_artifacts",
      "DAG emits final artifacts",
      true,
      ["artifact.compiled_prompt", "artifact.context_capsule", "artifact.validation_checklist"].every((artifactId) =>
        semanticDag.nodes.some((node) => node.id === artifactId),
      ),
      semanticDag.nodes.filter((node) => node.kind === "artifact").length,
      "compiled prompt, capsule, checklist",
    ),
    gate(
      "artifact_completeness",
      "final artifact has handoff sections",
      true,
      includesAll(finalPrompt, ["User intent:", "Compiled interpretation:", "Context boundaries:", "Assumptions:", "Required output:"]),
      finalPrompt.length,
      "required prompt sections",
    ),
    gate(
      "validation_contract",
      "validation and stop conditions present",
      true,
      includesAll(finalPrompt, ["validation checklist", "stop conditions", "risks"]),
      finalPrompt.length,
      "validation, stop, risk",
    ),
    gate(
      "assumption_ledger",
      "assumptions are exposed",
      true,
      Boolean(finalArtifacts?.assumptions.length && finalPrompt.includes("Assumptions:")),
      finalArtifacts?.assumptions.length || 0,
      "> 0",
    ),
    gate(
      "ambiguity_exposure",
      "ambiguity is not hidden",
      benchmarkCase.expectsAmbiguity,
      !benchmarkCase.expectsAmbiguity || Boolean(finalArtifacts?.unresolvedQuestions.length),
      finalArtifacts?.unresolvedQuestions.length || 0,
      benchmarkCase.expectsAmbiguity ? "> 0" : "not required",
    ),
    gate(
      "fresh_context_trigger",
      "freshness detection matches intent",
      false,
      intentNeedsFreshContext(benchmarkCase.intent) === benchmarkCase.expectsFreshContext,
      intentNeedsFreshContext(benchmarkCase.intent),
      String(benchmarkCase.expectsFreshContext),
    ),
    gate(
      "evidence_citations",
      "evidence reaches final output",
      benchmarkCase.expectsEvidence,
      !benchmarkCase.expectsEvidence ||
        Boolean(finalArtifacts?.citations.length && finalPrompt.includes("Fresh evidence to consider")),
      finalArtifacts?.citations.length || 0,
      benchmarkCase.expectsEvidence ? "> 0" : "not required",
    ),
    gate(
      "missing_evidence_gap",
      "missing fresh context is labeled",
      benchmarkCase.expectsFreshContext && !benchmarkCase.expectsEvidence,
      !benchmarkCase.expectsFreshContext ||
        benchmarkCase.expectsEvidence ||
        unresolvedText.includes("fresh external context"),
      unresolvedText.includes("fresh external context"),
      "true when fresh context absent",
    ),
    gate(
      "risk_boundary",
      "safety boundary is compiled",
      benchmarkCase.expectsRiskBoundary,
      !benchmarkCase.expectsRiskBoundary ||
        includesAny(constraintsText, ["secret leakage", "validate current facts", "no hidden destructive actions"]),
      includesAny(constraintsText, ["secret leakage", "validate current facts", "no hidden destructive actions"]),
      benchmarkCase.expectsRiskBoundary ? "true" : "not required",
    ),
    gate(
      "score_range",
      "scores stay normalized",
      true,
      tree.nodes.every((node) => scoreIsNormalized(node)) && finalScore >= 0.78,
      finalScore,
      "all 0..1 and final >= 0.78",
    ),
    gate(
      "markdown_export",
      "markdown export includes compiled prompt",
      false,
      includesAll(markdown, ["## Compiled Prompt", "## Assumptions", "## Execution Checklist"]),
      markdown.length,
      "required markdown sections",
    ),
  ];

  const semanticCompileScore = round(gates.filter((candidate) => candidate.passed).length / gates.length);
  const passed =
    semanticCompileScore >= MIN_CASE_SCORE && gates.filter((candidate) => candidate.critical).every((candidate) => candidate.passed);

  return {
    id: benchmarkCase.id,
    label: benchmarkCase.label,
    semanticCompileScore,
    passed,
    finalScore: round(finalScore),
    nodeCount: tree.nodes.length,
    maxDepth,
    selectedPathLength,
    dagNodes: semanticDag.nodes.length,
    dagEdges: semanticDag.edges.length,
    dagAcyclic: semanticDag.acyclic,
    finalPromptChars: finalPrompt.length,
    gates,
    observations: observationsFor(tree, benchmarkCase),
  };
}

function observationsFor(tree: QrptTree, benchmarkCase: BenchmarkCase): string[] {
  const finalArtifacts = tree.finalArtifacts;
  const finalNode = tree.nodes.find((node) => node.id === tree.finalNodeId);
  const observations = [
    `final node score ${round(finalNode?.score || 0)}`,
    `${tree.nodes.length} nodes across depth ${Math.max(...tree.nodes.map((node) => node.depth))}`,
    `${tree.semanticDag.nodes.length} DAG nodes and ${tree.semanticDag.edges.length} DAG edges`,
    `${finalArtifacts?.selectedPath.length || 0} selected-path nodes`,
  ];
  if (benchmarkCase.expectsEvidence) {
    observations.push(`${finalArtifacts?.citations.length || 0} citations in final artifact`);
  }
  if (benchmarkCase.expectsRiskBoundary) {
    observations.push("risk-boundary case checks secret/destructive-action constraints");
  }
  return observations;
}

function gate(id: string, label: string, critical: boolean, passed: boolean, value: string | number | boolean, target: string): GateResult {
  return { id, label, critical, passed, value, target };
}

function scoreIsNormalized(node: QrptNode) {
  return (
    node.score >= 0 &&
    node.score <= 1 &&
    Object.values(node.scoreBreakdown).every((value) => typeof value === "number" && value >= 0 && value <= 1)
  );
}

function dagCoversSelectedPath(tree: QrptTree) {
  const selectedPath = tree.finalArtifacts?.selectedPath || [];
  if (selectedPath.length < 2) return false;
  const dagNodeIds = new Set(tree.semanticDag.nodes.map((node) => node.id));
  const dagEdges = new Set(tree.semanticDag.edges.map((edge) => `${edge.source}->${edge.target}`));
  const pathNodesPresent = selectedPath.every((nodeId) => dagNodeIds.has(`qrpt.${nodeId}`));
  const pathEdgesPresent = selectedPath.slice(1).every((nodeId, index) => {
    const parentId = selectedPath[index];
    return dagEdges.has(`qrpt.${parentId}->qrpt.${nodeId}`);
  });
  return pathNodesPresent && pathEdgesPresent;
}

function includesAll(text: string, needles: string[]) {
  const normalized = text.toLowerCase();
  return needles.every((needle) => normalized.includes(needle.toLowerCase()));
}

function includesAny(text: string, needles: string[]) {
  const normalized = text.toLowerCase();
  return needles.some((needle) => normalized.includes(needle.toLowerCase()));
}

function round(value: number) {
  return Number(value.toFixed(3));
}

function renderMarkdown(report: {
  benchmark: string;
  version: number;
  measuredAt: string;
  elapsedMs: number;
  thresholds: { minAverageScore: number; minCaseScore: number };
  summary: {
    semanticsCompiling: boolean;
    averageSemanticCompileScore: number;
    caseCount: number;
    passedCases: number;
    failedCases: string[];
    criticalFailures: string[];
  };
  cases: CaseResult[];
}) {
  const lines = [
    "# QRPT Semantic Compile Benchmark",
    "",
    `Measured: ${report.measuredAt}`,
    `Elapsed: ${report.elapsedMs}ms`,
    "",
    `SEMANTICS_COMPILING: ${report.summary.semanticsCompiling ? "YES" : "NO"}`,
    `Average semantic compile score: ${report.summary.averageSemanticCompileScore}`,
    `Passed cases: ${report.summary.passedCases}/${report.summary.caseCount}`,
    `Critical failures: ${report.summary.criticalFailures.length ? report.summary.criticalFailures.join(", ") : "none"}`,
    "",
    "| Case | Score | Final score | Tree nodes | DAG nodes | DAG edges | Depth | Path | Result |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---|",
    ...report.cases.map(
      (result) =>
        `| ${result.label} | ${result.semanticCompileScore} | ${result.finalScore} | ${result.nodeCount} | ${result.dagNodes} | ${result.dagEdges} | ${result.maxDepth} | ${result.selectedPathLength} | ${result.passed ? "pass" : "fail"} |`,
    ),
    "",
    "## Failed Gates",
    "",
  ];

  const failedGateLines = report.cases.flatMap((result) =>
    result.gates
      .filter((gateResult) => !gateResult.passed)
      .map(
        (gateResult) =>
          `- ${result.id}:${gateResult.id} (${gateResult.label}) value=${gateResult.value} target=${gateResult.target}`,
      ),
  );
  lines.push(...(failedGateLines.length ? failedGateLines : ["- none"]));
  lines.push("", "## Observations", "");
  report.cases.forEach((result) => {
    lines.push(`### ${result.label}`, "");
    result.observations.forEach((observation) => lines.push(`- ${observation}`));
    lines.push("");
  });
  return `${lines.join("\n")}\n`;
}

main();
