import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { AUDIT_RUNS_FILE_PATH, JSON_INDENT, MAX_STORED_RUNS } from "./constants.js";
import type { AiDecision, AuditRunRecord } from "./types.js";

function readStoredRuns(): AuditRunRecord[] {
    if (!existsSync(AUDIT_RUNS_FILE_PATH)) {
        return [];
    }

    try {
        const raw = readFileSync(AUDIT_RUNS_FILE_PATH, "utf8");
        const parsed = JSON.parse(raw) as AuditRunRecord[];

        if (!Array.isArray(parsed)) {
            return [];
        }

        return parsed;
    } catch {
        return [];
    }
}

function writeStoredRuns(runs: AuditRunRecord[]): void {
    const folder = dirname(AUDIT_RUNS_FILE_PATH);

    if (!existsSync(folder)) {
        mkdirSync(folder, { recursive: true });
    }

    const serialized = JSON.stringify(runs, null, JSON_INDENT);

    writeFileSync(AUDIT_RUNS_FILE_PATH, serialized, "utf8");
}

export function saveAuditRun(run: AuditRunRecord): void {
    const existing = readStoredRuns();
    const updated = [run, ...existing.filter((entry) => entry.id !== run.id)].slice(0, MAX_STORED_RUNS);

    writeStoredRuns(updated);
}

export function listAuditRuns(): AuditRunRecord[] {
    return readStoredRuns();
}

export function findAuditRunById(runId: string): AuditRunRecord | null {
    const runs = readStoredRuns();

    if (runs.length === 0) {
        return null;
    }

    if (runId === "latest") {
        return runs[0];
    }

    const found = runs.find((run) => run.id === runId);

    return found ?? null;
}

export function updateFindingAiDecision(
    runId: string,
    findingId: string,
    decision: Exclude<AiDecision, "pending">,
): AuditRunRecord | null {
    const runs = readStoredRuns();
    const targetIndex = runs.findIndex((run) => run.id === runId || (runId === "latest" && run === runs[0]));

    if (targetIndex < 0) {
        return null;
    }

    const targetRun = runs[targetIndex];
    const findingExists = targetRun.findings.some((finding) => finding.id === findingId);

    if (!findingExists) {
        return null;
    }

    const updatedFindings = targetRun.findings.map((finding) => {
        if (finding.id !== findingId) {
            return finding;
        }

        return {
            id: finding.id,
            policyId: finding.policyId,
            policyTitle: finding.policyTitle,
            severity: finding.severity,
            resourceName: finding.resourceName,
            resourceType: finding.resourceType,
            resourceGroup: finding.resourceGroup,
            reason: finding.reason,
            explanation: finding.explanation,
            fieldChecked: finding.fieldChecked,
            ruleDescription: finding.ruleDescription,
            actualJson: finding.actualJson,
            expectedJson: finding.expectedJson,
            fixSummary: finding.fixSummary,
            fixCommand: finding.fixCommand,
            regoFilePath: finding.regoFilePath,
            regoFileName: finding.regoFileName,
            regoLineStart: finding.regoLineStart,
            regoLineEnd: finding.regoLineEnd,
            isAiJudgmentCall: finding.isAiJudgmentCall,
            aiConfidencePercent: finding.aiConfidencePercent,
            aiNote: finding.aiNote,
            aiDecision: decision,
        };
    });

    const nonCompliantNames = new Set(
        updatedFindings.filter((finding) => finding.aiDecision !== "accepted").map((finding) => finding.resourceName),
    );

    const updatedResources = targetRun.resources.map((resource) => {
        const resourceActive = updatedFindings.filter(
            (finding) => finding.resourceName === resource.name && finding.aiDecision !== "accepted",
        );

        return {
            name: resource.name,
            high: resourceActive.filter((finding) => finding.severity === "High").length,
            medium: resourceActive.filter((finding) => finding.severity === "Medium").length,
            low: resourceActive.filter((finding) => finding.severity === "Low").length,
            isCompliant: !nonCompliantNames.has(resource.name),
        };
    });

    const updatedRun: AuditRunRecord = {
        id: targetRun.id,
        timestampLabel: targetRun.timestampLabel,
        evaluatedAt: targetRun.evaluatedAt,
        resourceTypeId: targetRun.resourceTypeId,
        resourceTypeName: targetRun.resourceTypeName,
        source: targetRun.source,
        sourceLabel: targetRun.sourceLabel,
        policyCount: targetRun.policyCount,
        totalChecks: targetRun.totalChecks,
        resourceCount: targetRun.resourceCount,
        resources: updatedResources,
        findings: updatedFindings,
        evaluationMs: targetRun.evaluationMs,
    };

    runs[targetIndex] = updatedRun;
    writeStoredRuns(runs);

    return updatedRun;
}
