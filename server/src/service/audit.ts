import { enrichViolations } from "../audit-enrichment.js";
import { LATEST_RUN_ID } from "../constants.js";
import { formatRunTimestamp } from "../date-format.js";
import { evaluateAudit } from "../opa-client.js";
import { buildAuditPdfBuffer, type PdfExportOptions } from "../pdf-generator.js";
import {
    findAuditRunById,
    findLatestAuditRun,
    insertAuditRun,
    updateFindingDecision,
    updateRunResourceSummaries,
} from "../repository/audit.js";
import { findResourceTypeByArmType, listResourceTypes } from "../repository/resource-type.js";
import { readResource, readResourceSummary } from "../resource-files.js";
import type {
    AiDecision,
    AuditEvaluation,
    AuditFinding,
    AuditPolicyRule,
    AuditResourceSummary,
    AuditResult,
    AuditRunRecord,
    AuditSourceType,
    ResourceTypeOption,
    SeverityLevel,
} from "../types.js";
import { findPolicyRecord, listPolicyRecords } from "./policy.js";

export type AuditPdf = {
    fileName: string;
    pdfBuffer: Buffer;
};

const SEVERITY_RANK: Record<SeverityLevel, number> = {
    High: 0,
    Medium: 1,
    Low: 2,
};

export async function buildResourceTypeOptions(): Promise<ResourceTypeOption[]> {
    const resourceTypes = await listResourceTypes();
    const policyRecords = await listPolicyRecords();
    const options: ResourceTypeOption[] = [];

    for (const resourceType of resourceTypes) {
        const policyRecord = policyRecords.find((record) => record.resourceTypeId === resourceType.id);
        const policies: AuditPolicyRule[] = [];

        if (policyRecord) {
            for (const rule of policyRecord.rules) {
                policies.push({
                    id: rule.id,
                    title: rule.title,
                    severity: rule.severity,
                    fileName: policyRecord.fileName,
                });
            }
        }

        policies.sort((first, second) => first.id.localeCompare(second.id));

        const hasPolicies = policies.length > 0;
        let policyFilesLabel = "No policies yet";

        if (policyRecord && hasPolicies) {
            policyFilesLabel = policyRecord.fileName;
        }

        options.push({
            id: resourceType.id,
            shortCode: resourceType.shortCode,
            name: resourceType.name,
            azureType: resourceType.armType,
            policyCount: policies.length,
            policyFilesLabel,
            opaPackage: resourceType.opaPackage,
            isEnabled: hasPolicies,
            policies,
        });
    }

    return options;
}

export async function findResourceTypeOption(resourceTypeId: string): Promise<ResourceTypeOption | undefined> {
    const options = await buildResourceTypeOptions();
    const foundOption = options.find((option) => option.id === resourceTypeId);

    return foundOption;
}

// Picks the OPA package from the resource's ARM type. Returns null when no resource
// type matches, since there is then no policy package to evaluate against.
export async function evaluateResource(resource: Record<string, unknown>): Promise<AuditEvaluation | null> {
    const armType = typeof resource["type"] === "string" ? resource["type"] : "";
    const resourceType = await findResourceTypeByArmType(armType);

    if (!resourceType) {
        return null;
    }

    const evaluation = await evaluateAudit(resource, resourceType.opaPackage);

    return evaluation;
}

export async function runSingleResourceAudit(resourceId: string): Promise<AuditResult | null> {
    const summary = readResourceSummary(resourceId);
    const resource = readResource(resourceId) as Record<string, unknown>;
    const evaluation = await evaluateResource(resource);

    if (!evaluation) {
        return null;
    }

    const auditResult: AuditResult = {
        resourceId,
        resourceName: summary.name,
        resourceType: summary.type,
        isCompliant: evaluation.isCompliant,
        violations: evaluation.violations,
        evaluationMs: evaluation.evaluationMs,
        evaluatedAt: new Date().toISOString(),
    };

    return auditResult;
}

function countFindingsBySeverity(findings: AuditFinding[], severity: SeverityLevel): number {
    let count = 0;

    for (const finding of findings) {
        if (finding.severity === severity) {
            count += 1;
        }
    }

    return count;
}

function compareFindings(first: AuditFinding, second: AuditFinding): number {
    const rankDifference = SEVERITY_RANK[first.severity] - SEVERITY_RANK[second.severity];

    if (rankDifference !== 0) {
        return rankDifference;
    }

    return first.policyId.localeCompare(second.policyId);
}

export async function runBatchAudit(
    typeOption: ResourceTypeOption,
    payloads: Record<string, unknown>[],
    source: AuditSourceType,
    sourceLabel: string,
): Promise<AuditRunRecord> {
    const now = new Date();
    const runId = `run-${now.getTime()}`;
    const policyRecord = await findPolicyRecord(typeOption.id);
    const allFindings: AuditFinding[] = [];
    const resourceSummaries: AuditResourceSummary[] = [];
    let totalEvaluationMs = 0;

    for (let index = 0; index < payloads.length; index += 1) {
        const resource = payloads[index];
        const resourceName = typeof resource["name"] === "string" ? resource["name"] : `resource-${index + 1}`;
        const evaluation = await evaluateAudit(resource, typeOption.opaPackage);
        const findingIdPrefix = `${runId}-r${index + 1}`;

        totalEvaluationMs += evaluation.evaluationMs;

        const findings = enrichViolations(evaluation.violations, resource, resourceName, findingIdPrefix, policyRecord);

        resourceSummaries.push({
            name: resourceName,
            high: countFindingsBySeverity(findings, "High"),
            medium: countFindingsBySeverity(findings, "Medium"),
            low: countFindingsBySeverity(findings, "Low"),
            isCompliant: findings.length === 0,
        });

        for (const finding of findings) {
            allFindings.push(finding);
        }
    }

    allFindings.sort(compareFindings);

    const run: AuditRunRecord = {
        id: runId,
        timestampLabel: formatRunTimestamp(now),
        evaluatedAt: now.toISOString(),
        resourceTypeId: typeOption.id,
        resourceTypeName: typeOption.name,
        source,
        sourceLabel,
        policyCount: typeOption.policyCount,
        totalChecks: payloads.length * typeOption.policyCount,
        resourceCount: payloads.length,
        resources: resourceSummaries,
        findings: allFindings,
        evaluationMs: Number(totalEvaluationMs.toFixed(2)),
    };

    await insertAuditRun(run);

    return run;
}

export async function findAuditRun(runId: string): Promise<AuditRunRecord | null> {
    const isLatestRequest = runId === LATEST_RUN_ID;

    if (isLatestRequest) {
        const latestRun = await findLatestAuditRun();

        return latestRun;
    }

    const run = await findAuditRunById(runId);

    return run;
}

// Accepted findings no longer count against a resource, so the per-resource counts
// and compliance flags are rebuilt from the findings that are still active.
function rebuildResourceSummaries(run: AuditRunRecord): AuditResourceSummary[] {
    const resourceSummaries: AuditResourceSummary[] = [];

    for (const resource of run.resources) {
        const activeFindings: AuditFinding[] = [];

        for (const finding of run.findings) {
            const isSameResource = finding.resourceName === resource.name;
            const isStillActive = finding.aiDecision !== "accepted";

            if (isSameResource && isStillActive) {
                activeFindings.push(finding);
            }
        }

        resourceSummaries.push({
            name: resource.name,
            high: countFindingsBySeverity(activeFindings, "High"),
            medium: countFindingsBySeverity(activeFindings, "Medium"),
            low: countFindingsBySeverity(activeFindings, "Low"),
            isCompliant: activeFindings.length === 0,
        });
    }

    return resourceSummaries;
}

export async function updateFindingAiDecision(
    runId: string,
    findingId: string,
    decision: Exclude<AiDecision, "pending">,
): Promise<AuditRunRecord | null> {
    const run = await findAuditRun(runId);

    if (!run) {
        return null;
    }

    const targetFinding = run.findings.find((finding) => finding.id === findingId);

    if (!targetFinding) {
        return null;
    }

    targetFinding.aiDecision = decision;

    const resourceSummaries = rebuildResourceSummaries(run);

    await updateFindingDecision(run.id, findingId, decision);
    await updateRunResourceSummaries(run.id, resourceSummaries);

    run.resources = resourceSummaries;

    return run;
}

export async function buildAuditPdf(runId: string, options: PdfExportOptions): Promise<AuditPdf | null> {
    const run = await findAuditRun(runId);

    if (!run) {
        return null;
    }

    const pdfBuffer = buildAuditPdfBuffer(run, options);
    const dateSlug = run.evaluatedAt.slice(0, 10);
    const fileName = `policylens-${run.resourceTypeId}-audit-${dateSlug}.pdf`;

    return { fileName, pdfBuffer };
}
