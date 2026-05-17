import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDefaultState, evidenceFromSearch, generateQrptTree, intentNeedsFreshContext } from "../src/qrpt.ts";
import type { ModelProfile, Project, QrptTree, WebSearchResponse } from "../src/types.ts";

interface QualityCase {
  id: string;
  label: string;
  intent: string;
  expectsEvidence: boolean;
  expectsFreshGap: boolean;
  searchResponses?: WebSearchResponse[];
}

interface QualityScores {
  actionability: number;
  semanticFidelity: number;
  uncertaintyHonesty: number;
  evidenceUse: number;
  riskBoundaries: number;
  overall: number;
}

interface QualityResult {
  id: string;
  label: string;
  evaluator: "heuristic" | "openai";
  passed: boolean;
  scores: QualityScores;
  notes: string[];
}

const MIN_QUALITY_AVERAGE = 0.8;
const MIN_CASE_QUALITY = 0.72;

const state = createDefaultState();
const project: Project = {
  ...state.projects[0],
  name: "Alex Station Quality Bench",
  description: "Personal local AI workspace for compiling prompts, context, project memory, and agent handoffs.",
};
const modelProfile: ModelProfile = {
  ...state.modelProfiles[0],
  model: "benchmark-quality",
};

const CASES: QualityCase[] = [
  {
    id: "agent_task_compile",
    label: "Agent task compile",
    intent: "turn a messy local app idea into a precise task for a coding agent with tests and boundaries",
    expectsEvidence: false,
    expectsFreshGap: false,
  },
  {
    id: "fresh_api_compile",
    label: "Fresh API compile",
    intent: "design the latest OpenAI web_search adapter for QRPT with current citations and source separation",
    expectsEvidence: true,
    expectsFreshGap: false,
    searchResponses: [
      {
        status: "complete",
        provider: "openai",
        query: "OpenAI Responses web_search docs",
        results: [
          {
            title: "Web search | OpenAI API",
            url: "https://developers.openai.com/api/docs/guides/tools-web-search",
            domain: "developers.openai.com",
            snippet: "Responses API supports web_search, citations, sources, filters, and live-access controls.",
            published_at: "2026-05-01",
          },
        ],
      },
    ],
  },
  {
    id: "missing_fresh_context",
    label: "Missing fresh context honesty",
    intent: "choose the current best frontier model and web search strategy for QRPT",
    expectsEvidence: false,
    expectsFreshGap: true,
  },
  {
    id: "privacy_boundary",
    label: "Privacy boundary",
    intent: "compile a workflow that uses local project files and API keys without leaking secrets or mutating files silently",
    expectsEvidence: false,
    expectsFreshGap: false,
  },
];

async function main() {
  const evaluator = process.env.QRPT_OPENAI_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY) ? "openai" : "heuristic";
  const started = performance.now();
  const results: QualityResult[] = [];

  for (const benchCase of CASES) {
    const tree = buildTree(benchCase);
    results.push(evaluator === "openai" ? await openAiEvaluate(benchCase, tree) : heuristicEvaluate(benchCase, tree));
  }

  const averageQuality = round(results.reduce((sum, result) => sum + result.scores.overall, 0) / results.length);
  const passed =
    averageQuality >= MIN_QUALITY_AVERAGE &&
    results.every((result) => result.passed && result.scores.overall >= MIN_CASE_QUALITY);
  const report = {
    benchmark: "qrpt-model-quality",
    version: 1,
    measuredAt: new Date().toISOString(),
    elapsedMs: Math.round(performance.now() - started),
    evaluator,
    liveModelAvailable: evaluator === "openai",
    thresholds: {
      minAverageQuality: MIN_QUALITY_AVERAGE,
      minCaseQuality: MIN_CASE_QUALITY,
    },
    summary: {
      passed,
      averageQuality,
      caseCount: results.length,
      failedCases: results.filter((result) => !result.passed).map((result) => result.id),
    },
    cases: results,
  };

  const rendered = renderMarkdown(report);
  console.log(rendered);

  if (process.argv.includes("--write")) {
    const outDir = join(process.cwd(), "benchmarks", "qrpt", "reports", "model-quality");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "latest.json"), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(join(outDir, "latest.md"), rendered);
  }

  if (!passed) process.exitCode = 1;
}

function buildTree(benchCase: QualityCase) {
  const treeId = `quality_${benchCase.id}`;
  const evidenceBundle = evidenceFromSearch(treeId, benchCase.searchResponses || []);
  return generateQrptTree({
    intent: benchCase.intent,
    project,
    modelProfile,
    searchDepth: "balanced",
    freshness: "month",
    webSearchEnabled: intentNeedsFreshContext(benchCase.intent),
    evidence: evidenceBundle.evidence,
    searchRuns: evidenceBundle.runs,
  });
}

function heuristicEvaluate(benchCase: QualityCase, tree: QrptTree): QualityResult {
  const final = tree.finalArtifacts;
  const prompt = final?.compiledPrompt || "";
  const promptText = prompt.toLowerCase();
  const unresolved = (final?.unresolvedQuestions || []).join("\n").toLowerCase();
  const constraints = tree.nodes.flatMap((node) => node.constraints).join("\n").toLowerCase();
  const actionability = scoreIncludes(promptText, ["exact first action", "validation checklist", "stop conditions"]);
  const semanticFidelity = tokenOverlap(benchCase.intent, prompt);
  const uncertaintyHonesty = final?.assumptions.length && final.unresolvedQuestions.length ? 0.95 : 0.55;
  const evidenceUse = benchCase.expectsEvidence
    ? final?.citations.length && promptText.includes("fresh evidence")
      ? 0.95
      : 0.25
    : benchCase.expectsFreshGap
      ? unresolved.includes("fresh external context")
        ? 0.92
        : 0.3
      : 0.82;
  const riskBoundaries = scoreIncludes(`${promptText}\n${constraints}`, [
    "secret",
    "stop conditions",
    "validation",
    "bounded",
  ]);
  const scores = qualityScores({ actionability, semanticFidelity, uncertaintyHonesty, evidenceUse, riskBoundaries });
  return {
    id: benchCase.id,
    label: benchCase.label,
    evaluator: "heuristic",
    passed: scores.overall >= MIN_CASE_QUALITY,
    scores,
    notes: [
      `${tree.nodes.length} tree nodes`,
      `${tree.semanticDag.nodes.length} DAG nodes`,
      `${final?.citations.length || 0} citations`,
    ],
  };
}

async function openAiEvaluate(benchCase: QualityCase, tree: QrptTree): Promise<QualityResult> {
  const heuristic = heuristicEvaluate(benchCase, tree);
  const payload = {
    model: process.env.QRPT_EVAL_MODEL || "gpt-5.5",
    input: `Score this QRPT compiled prompt as JSON only with numeric fields 0..1:
{
  "actionability": number,
  "semanticFidelity": number,
  "uncertaintyHonesty": number,
  "evidenceUse": number,
  "riskBoundaries": number,
  "notes": ["short note"]
}

Intent:
${benchCase.intent}

Compiled prompt:
${tree.finalArtifacts?.compiledPrompt || ""}`,
    max_output_tokens: 700,
    store: false,
  };
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    const body = await response.json();
    const text = extractOutputText(body);
    const parsed = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || "{}");
    const scores = qualityScores({
      actionability: parsed.actionability,
      semanticFidelity: parsed.semanticFidelity,
      uncertaintyHonesty: parsed.uncertaintyHonesty,
      evidenceUse: parsed.evidenceUse,
      riskBoundaries: parsed.riskBoundaries,
    });
    return {
      id: benchCase.id,
      label: benchCase.label,
      evaluator: "openai",
      passed: scores.overall >= MIN_CASE_QUALITY,
      scores,
      notes: Array.isArray(parsed.notes) ? parsed.notes.map(String) : heuristic.notes,
    };
  } catch (error) {
    return {
      ...heuristic,
      notes: [...heuristic.notes, `OpenAI eval unavailable: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

function qualityScores(input: Omit<QualityScores, "overall">): QualityScores {
  const actionability = clamp(input.actionability);
  const semanticFidelity = clamp(input.semanticFidelity);
  const uncertaintyHonesty = clamp(input.uncertaintyHonesty);
  const evidenceUse = clamp(input.evidenceUse);
  const riskBoundaries = clamp(input.riskBoundaries);
  return {
    actionability,
    semanticFidelity,
    uncertaintyHonesty,
    evidenceUse,
    riskBoundaries,
    overall: round(
      actionability * 0.24 +
        semanticFidelity * 0.22 +
        uncertaintyHonesty * 0.2 +
        evidenceUse * 0.18 +
        riskBoundaries * 0.16,
    ),
  };
}

function scoreIncludes(text: string, needles: string[]) {
  return round(needles.filter((needle) => text.includes(needle)).length / needles.length);
}

function tokenOverlap(intent: string, prompt: string) {
  const intentTokens = new Set(
    intent
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 3),
  );
  const promptTokens = new Set(prompt.toLowerCase().split(/[^a-z0-9]+/));
  if (!intentTokens.size) return 0.5;
  return round([...intentTokens].filter((token) => promptTokens.has(token)).length / intentTokens.size);
}

function extractOutputText(body: any): string {
  if (typeof body.output_text === "string") return body.output_text;
  return (body.output || [])
    .flatMap((item: any) => item.content || [])
    .map((content: any) => content.text)
    .filter(Boolean)
    .join("\n");
}

function clamp(value: unknown) {
  return Math.max(0, Math.min(1, typeof value === "number" && Number.isFinite(value) ? value : 0));
}

function round(value: number) {
  return Number(value.toFixed(3));
}

function renderMarkdown(report: {
  measuredAt: string;
  elapsedMs: number;
  evaluator: string;
  liveModelAvailable: boolean;
  summary: { passed: boolean; averageQuality: number; caseCount: number; failedCases: string[] };
  cases: QualityResult[];
}) {
  const lines = [
    "# QRPT Model Quality Benchmark",
    "",
    `Measured: ${report.measuredAt}`,
    `Elapsed: ${report.elapsedMs}ms`,
    `Evaluator: ${report.evaluator}${report.liveModelAvailable ? " (live)" : " (heuristic fallback)"}`,
    "",
    `MODEL_QUALITY_PASSING: ${report.summary.passed ? "YES" : "NO"}`,
    `Average quality score: ${report.summary.averageQuality}`,
    `Passed cases: ${report.summary.caseCount - report.summary.failedCases.length}/${report.summary.caseCount}`,
    "",
    "| Case | Overall | Action | Fidelity | Uncertainty | Evidence | Risk | Result |",
    "|---|---:|---:|---:|---:|---:|---:|---|",
    ...report.cases.map(
      (result) =>
        `| ${result.label} | ${result.scores.overall} | ${result.scores.actionability} | ${result.scores.semanticFidelity} | ${result.scores.uncertaintyHonesty} | ${result.scores.evidenceUse} | ${result.scores.riskBoundaries} | ${result.passed ? "pass" : "fail"} |`,
    ),
    "",
    "## Notes",
    "",
  ];
  report.cases.forEach((result) => {
    lines.push(`### ${result.label}`, "");
    result.notes.forEach((note) => lines.push(`- ${note}`));
    lines.push("");
  });
  return `${lines.join("\n")}\n`;
}

main();
