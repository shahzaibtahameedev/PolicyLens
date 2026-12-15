import { buildAuditPdfBuffer } from "../helpers/pdf-helper.js";
import { AuditRepository } from "../repository/audit.js";
import { OpaRepository } from "../repository/opa.js";
import { ResourceRepository } from "../repository/resource.js";
import { ResourceTypeRepository } from "../repository/resource-type.js";
import { JSON_INDENT, LATEST_RUN_ID } from "../utils/constants.js";
import type {
    AiDecision,
    AuditEvaluation,
    AuditFinding,
    AuditPolicyRule,
    AuditResourceSummary,
    AuditResult,
    AuditRunRecord,
    AuditSourceType,
    PdfExportOptions,
    PolicyFileRecord,
    ResourceTypeOption,
    SeverityLevel,
    Violation,
} from "../utils/types.js";
import { formatRunTimestamp } from "../utils/utils.js";
import { getPolicyRecord, getPolicyRecords } from "./policy.js";

export type AuditPdf = {
    fileName: string;
    pdfBuffer: Buffer;
};

type RuleSource = {
    title: string;
    filePath: string;
    fileName: string;
    lineStart: number;
    lineEnd: number;
};

type AiJudgment = {
    isAiJudgmentCall: boolean;
    aiConfidencePercent?: number;
    aiNote?: string;
};

// Explanations, rules, expected values and fixes will come from the AI agent. Until it
// is wired in, findings carry this text and only OPA's raw output is real.
const AI_PENDING_TEXT = "Soon to be fetched from AI.";

const RESOURCE_GROUP_PATTERN = /\/resourceGroups\/([^/]+)\//i;
const DEFAULT_RESOURCE_GROUP = "rg-default";

const SEVERITY_RANK: Record<SeverityLevel, number> = {
    High: 0,
    Medium: 1,
    Low: 2,
};

function getAuditSeverity(rawSeverity: string): SeverityLevel {
    if (rawSeverity === "High" || rawSeverity === "Medium" || rawSeverity === "Low") {
        return rawSeverity;
    }

    return "Medium";
}

function getAuditResourceGroup(resource: Record<string, unknown>): string {
    const resourceId = typeof resource["id"] === "string" ? resource["id"] : "";
    const match = RESOURCE_GROUP_PATTERN.exec(resourceId);

    if (match) {
        return match[1];
    }

    const explicitGroup = typeof resource["resourceGroup"] === "string" ? resource["resourceGroup"] : "";

    if (explicitGroup) {
        return explicitGroup;
    }

    return DEFAULT_RESOURCE_GROUP;
}

function getAuditActualJson(field: string, actual: unknown): string {
    const formattedValue = JSON.stringify(actual, null, JSON_INDENT);

    if (formattedValue === undefined) {
        return `"${field}": null`;
    }

    return `"${field}": ${formattedValue}`;
}

function getAuditResourceTypeLabel(azureType: string): string {
    const lower = azureType.toLowerCase();

    if (lower.includes("storageaccounts")) {
        return "Storage Account";
    }

    if (lower.includes("workflows")) {
        return "Logic App";
    }

    if (lower.includes("sites")) {
        return "Function App";
    }

    return azureType;
}

// Policy ids repeat across files, so the lookup is limited to the audited type's own file.
function getAuditRuleSource(policyRecord: PolicyFileRecord | null, policyId: string): RuleSource {
    if (!policyRecord) {
        return {
            title: `Policy ${policyId}`,
            filePath: "",
            fileName: "",
            lineStart: 1,
            lineEnd: 10,
        };
    }

    const rule = policyRecord.rules.find((entry) => entry.id === policyId);

    if (!rule) {
        return {
            title: `Policy ${policyId}`,
            filePath: policyRecord.filePath,
            fileName: policyRecord.fileName,
            lineStart: 1,
            lineEnd: 10,
        };
    }

    return {
        title: rule.title,
        filePath: policyRecord.filePath,
        fileName: policyRecord.fileName,
        lineStart: rule.line,
        lineEnd: rule.line + 8,
    };
}

function getAuditAiJudgment(violation: Violation, resource: Record<string, unknown>): AiJudgment {
    if (violation.policy_id !== "01") {
        return { isAiJudgmentCall: false };
    }

    const tags = resource["tags"];
    const isTagObject = typeof tags === "object" && tags !== null && !Array.isArray(tags);

    if (!isTagObject) {
        return { isAiJudgmentCall: false };
    }

    const tagRecord = tags as Record<string, unknown>;
    const tagKeys = Object.keys(tagRecord);
    const hasNearEnvTag = tagKeys.some((key) => {
        const lower = key.toLowerCase();

        return key !== "Environment" && (lower === "env" || lower === "environment" || lower === "stage");
    });

    if (!hasNearEnvTag) {
        return { isAiJudgmentCall: false };
    }

    return {
        isAiJudgmentCall: true,
        aiConfidencePercent: 72,
        aiNote: "OPA failed this check on an exact tag-name match. The agent thinks the intent is probably met, but a reviewer should decide.",
    };
}

// Turns OPA's raw violations into findings. Only the OPA fields are real for now; the
// rest carries AI_PENDING_TEXT until the AI agent is wired in.
function createAuditFindings(
    violations: Violation[],
    resource: Record<string, unknown>,
    resourceName: string,
    idPrefix: string,
    policyRecord: PolicyFileRecord | null,
): AuditFinding[] {
    const resourceGroup = getAuditResourceGroup(resource);
    const findings: AuditFinding[] = [];

    for (let index = 0; index < violations.length; index += 1) {
        const violation = violations[index];
        const source = getAuditRuleSource(policyRecord, violation.policy_id);
        const aiJudgment = getAuditAiJudgment(violation, resource);

        findings.push({
            id: `${idPrefix}-${index + 1}`,
            policyId: violation.policy_id,
            policyTitle: source.title,
            severity: getAuditSeverity(violation.severity),
            resourceName,
            resourceType: getAuditResourceTypeLabel(violation.resource_type),
            resourceGroup,
            reason: violation.message,
            explanation: AI_PENDING_TEXT,
            fieldChecked: violation.field,
            ruleDescription: AI_PENDING_TEXT,
            actualJson: getAuditActualJson(violation.field, violation.actual),
            expectedJson: AI_PENDING_TEXT,
            fixSummary: AI_PENDING_TEXT,
            fixCommand: AI_PENDING_TEXT,
            regoFilePath: source.filePath,
            regoFileName: source.fileName,
            regoLineStart: source.lineStart,
            regoLineEnd: source.lineEnd,
            isAiJudgmentCall: aiJudgment.isAiJudgmentCall,
            aiConfidencePercent: aiJudgment.aiConfidencePercent,
            aiNote: aiJudgment.aiNote,
            aiDecision: "pending",
        });
    }

    return findings;
}

function getAuditFindingCount(findings: AuditFinding[], severity: SeverityLevel): number {
    let count = 0;

    for (const finding of findings) {
        if (finding.severity === severity) {
            count += 1;
        }
    }

    return count;
}

function getAuditFindingSortOrder(first: AuditFinding, second: AuditFinding): number {
    const rankDifference = SEVERITY_RANK[first.severity] - SEVERITY_RANK[second.severity];

    if (rankDifference !== 0) {
        return rankDifference;
    }

    return first.policyId.localeCompare(second.policyId);
}

// Accepted findings no longer count against a resource, so the per-resource counts
// and compliance flags are rebuilt from the findings that are still active.
function getAuditResourceSummaries(run: AuditRunRecord): AuditResourceSummary[] {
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
            high: getAuditFindingCount(activeFindings, "High"),
            medium: getAuditFindingCount(activeFindings, "Medium"),
            low: getAuditFindingCount(activeFindings, "Low"),
            isCompliant: activeFindings.length === 0,
        });
    }

    return resourceSummaries;
}

export function getAuditSourceLabel(requestedLabel: string | undefined, source: AuditSourceType): string {
    if (requestedLabel) {
        return requestedLabel;
    }

    if (source === "Azure") {
        return "Azure subscription";
    }

    return "JSON upload";
}

export async function getAuditResourceTypeOptions(): Promise<ResourceTypeOption[]> {
    const resourceTypes = await ResourceTypeRepository.listResourceTypes();
    const policyRecords = await getPolicyRecords();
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

export async function getAuditResourceTypeOption(resourceTypeId: string): Promise<ResourceTypeOption | undefined> {
    const options = await getAuditResourceTypeOptions();
    const foundOption = options.find((option) => option.id === resourceTypeId);

    return foundOption;
}

// Picks the OPA package from the resource's ARM type. Returns null when no resource
// type matches, since there is then no policy package to evaluate against.
export async function getAuditEvaluation(resource: Record<string, unknown>): Promise<AuditEvaluation | null> {
    const armType = typeof resource["type"] === "string" ? resource["type"] : "";
    const resourceType = await ResourceTypeRepository.findResourceTypeByArmType(armType);

    if (!resourceType) {
        return null;
    }

    const evaluation = await OpaRepository.evaluateAudit(resource, resourceType.opaPackage);

    return evaluation;
}

export async function getAuditSingleResourceResult(resourceId: string): Promise<AuditResult | null> {
    const summary = ResourceRepository.readResourceSummary(resourceId);
    const resource = ResourceRepository.readResource(resourceId) as Record<string, unknown>;
    const evaluation = await getAuditEvaluation(resource);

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

export async function createAuditRun(
    typeOption: ResourceTypeOption,
    payloads: Record<string, unknown>[],
    source: AuditSourceType,
    sourceLabel: string,
): Promise<AuditRunRecord> {
    const now = new Date();
    const runId = `run-${now.getTime()}`;
    const policyRecord = await getPolicyRecord(typeOption.id);
    const allFindings: AuditFinding[] = [];
    const resourceSummaries: AuditResourceSummary[] = [];
    let totalEvaluationMs = 0;

    for (let index = 0; index < payloads.length; index += 1) {
        const resource = payloads[index];
        const resourceName = typeof resource["name"] === "string" ? resource["name"] : `resource-${index + 1}`;
        const evaluation = await OpaRepository.evaluateAudit(resource, typeOption.opaPackage);
        const findingIdPrefix = `${runId}-r${index + 1}`;

        totalEvaluationMs += evaluation.evaluationMs;

        const findings = createAuditFindings(
            evaluation.violations,
            resource,
            resourceName,
            findingIdPrefix,
            policyRecord,
        );

        resourceSummaries.push({
            name: resourceName,
            high: getAuditFindingCount(findings, "High"),
            medium: getAuditFindingCount(findings, "Medium"),
            low: getAuditFindingCount(findings, "Low"),
            isCompliant: findings.length === 0,
        });

        for (const finding of findings) {
            allFindings.push(finding);
        }
    }

    allFindings.sort(getAuditFindingSortOrder);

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

    await AuditRepository.insertAuditRun(run);

    return run;
}

export async function getAuditRun(runId: string): Promise<AuditRunRecord | null> {
    const isLatestRequest = runId === LATEST_RUN_ID;

    if (isLatestRequest) {
        const latestRun = await AuditRepository.findLatestAuditRun();

        return latestRun;
    }

    const run = await AuditRepository.findAuditRunById(runId);

    return run;
}

export async function updateAuditFindingDecision(
    runId: string,
    findingId: string,
    decision: Exclude<AiDecision, "pending">,
): Promise<AuditRunRecord | null> {
    const run = await getAuditRun(runId);

    if (!run) {
        return null;
    }

    const targetFinding = run.findings.find((finding) => finding.id === findingId);

    if (!targetFinding) {
        return null;
    }

    targetFinding.aiDecision = decision;

    const resourceSummaries = getAuditResourceSummaries(run);

    await AuditRepository.updateFindingDecision(run.id, findingId, decision);
    await AuditRepository.updateRunResourceSummaries(run.id, resourceSummaries);

    run.resources = resourceSummaries;

    return run;
}

export async function createAuditPdf(runId: string, options: PdfExportOptions): Promise<AuditPdf | null> {
    const run = await getAuditRun(runId);

    if (!run) {
        return null;
    }

    const pdfBuffer = buildAuditPdfBuffer(run, options);
    const dateSlug = run.evaluatedAt.slice(0, 10);
    const fileName = `policylens-${run.resourceTypeId}-audit-${dateSlug}.pdf`;

    return { fileName, pdfBuffer };
}
