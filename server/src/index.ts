import { serve } from "@hono/node-server";
import { Hono } from "hono";
import {
    AZURE_MOCK_ACCOUNT,
    AZURE_MOCK_SUBSCRIPTIONS,
    buildResourceTypeOptions,
    findResourceTypeOption,
    getAzureResourcePayloads,
    listAzureResourceRows,
} from "./audit-catalog.js";
import { enrichViolations } from "./audit-enrichment.js";
import { findAuditRunById, saveAuditRun, updateFindingAiDecision } from "./audit-store.js";
import {
    HTTP_BAD_GATEWAY,
    HTTP_BAD_REQUEST,
    HTTP_CONFLICT,
    HTTP_CREATED,
    HTTP_INTERNAL_SERVER_ERROR,
    HTTP_NOT_FOUND,
    INVALID_ID_MESSAGE,
    OPA_ENDPOINT_DISPLAY,
    OPA_UNREACHABLE_MESSAGE,
    PDF_CONTENT_TYPE,
    REGO_EXTENSION,
    SERVER_PORT,
    TEST_FILE_SUFFIX,
} from "./constants.js";
import { checkOpaHealth, evaluateAudit, installPolicy } from "./opa-client.js";
import { buildAuditPdfBuffer } from "./pdf-generator.js";
import { buildPolicyRecord, policyFileExists, readPolicies, readPolicyRecords, writePolicyFile } from "./policy-files.js";
import { buildCoverageCards } from "./policy-parser.js";
import { syncPoliciesToOpa } from "./policy-sync.js";
import { readResource, readResourceSummaries, readResourceSummary, resourceFileExists } from "./resource-files.js";
import type {
    AiDecision,
    AuditFinding,
    AuditResourceSummary,
    AuditResult,
    AuditRunRecord,
    AuditSourceType,
    SeverityLevel,
} from "./types.js";
import { isSafeId } from "./validation.js";

interface CreatePolicyRequest {
    fileName?: string;
    code?: string;
}

interface SavePolicyRequest {
    code?: string;
    text?: string;
}

interface RunAuditRequest {
    resourceId?: string;
    resourceTypeId?: string;
    source?: AuditSourceType;
    sourceLabel?: string;
    resources?: Record<string, unknown>[];
    azureResourceIds?: string[];
}

interface UpdateFindingDecisionRequest {
    decision?: AiDecision;
}

interface ExportPdfRequest {
    includeAiJudgmentCalls?: boolean;
    includeRecommendedFixes?: boolean;
}

const SEVERITY_RANK: Record<SeverityLevel, number> = {
    High: 0,
    Medium: 1,
    Low: 2,
};

function normalizePolicyId(rawFileName: string): string {
    const trimmed = rawFileName.trim();

    if (trimmed.endsWith(REGO_EXTENSION)) {
        return trimmed.slice(0, -REGO_EXTENSION.length);
    }

    return trimmed;
}

function formatRunTimestamp(date: Date): string {
    const datePart = date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
    const timePart = date.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    });

    return `${datePart} ${timePart}`;
}

function resolveResourcePayloads(requestBody: RunAuditRequest): Record<string, unknown>[] {
    if (requestBody.source === "Azure" && Array.isArray(requestBody.azureResourceIds)) {
        return getAzureResourcePayloads(requestBody.azureResourceIds);
    }

    if (Array.isArray(requestBody.resources)) {
        return requestBody.resources;
    }

    return [];
}

const app = new Hono();

app.get("/api/health", async (context) => {
    const isOpaReachable = await checkOpaHealth();
    const policies = readPolicies();
    const resources = readResourceSummaries();

    return context.json({
        isOpaReachable,
        opaEndpoint: OPA_ENDPOINT_DISPLAY,
        policyCount: policies.length,
        resourceCount: resources.length,
    });
});

app.get("/api/policies", (context) => {
    const files = readPolicyRecords();
    const coverage = buildCoverageCards(files);

    return context.json({
        files,
        coverage,
        opaEndpoint: OPA_ENDPOINT_DISPLAY,
    });
});

app.post("/api/policies", async (context) => {
    const requestBody = await context.req.json<CreatePolicyRequest>();
    const rawFileName = requestBody.fileName;
    const regoCode = requestBody.code;

    if (typeof rawFileName !== "string" || rawFileName.trim().length === 0) {
        return context.json({ message: "Request body must include a fileName" }, HTTP_BAD_REQUEST);
    }

    if (rawFileName.trim().endsWith(TEST_FILE_SUFFIX)) {
        return context.json({ message: "Test files (*_test.rego) cannot be uploaded here" }, HTTP_BAD_REQUEST);
    }

    const policyId = normalizePolicyId(rawFileName);
    const isSafePolicyId = isSafeId(policyId);

    if (!isSafePolicyId) {
        return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
    }

    const alreadyExists = policyFileExists(policyId);

    if (alreadyExists) {
        return context.json(
            { message: `Policy "${policyId}${REGO_EXTENSION}" already exists` },
            HTTP_CONFLICT,
        );
    }

    if (typeof regoCode !== "string" || regoCode.trim().length === 0) {
        return context.json({ message: "Request body must include the Rego code" }, HTTP_BAD_REQUEST);
    }

    const installResult = await installPolicy(policyId, regoCode);

    if (!installResult.isInstalled) {
        return context.json(
            { message: installResult.message, errors: installResult.compileErrors },
            HTTP_BAD_REQUEST,
        );
    }

    writePolicyFile(policyId, regoCode);
    const createdFile = buildPolicyRecord(policyId);

    return context.json(
        {
            file: createdFile,
            message: installResult.message,
        },
        HTTP_CREATED,
    );
});

// OPA is the gatekeeper: the file is only written once the module has compiled there,
// so a rejected edit leaves both the repo and the running policy untouched.
app.put("/api/policies/:id", async (context) => {
    const policyId = context.req.param("id");
    const isSafePolicyId = isSafeId(policyId);

    if (!isSafePolicyId) {
        return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
    }

    const fileExists = policyFileExists(policyId);

    if (!fileExists) {
        return context.json({ message: `There is no policy named "${policyId}"` }, HTTP_NOT_FOUND);
    }

    const requestBody = await context.req.json<SavePolicyRequest>();
    const regoText = requestBody.code ?? requestBody.text;
    const hasRegoText = typeof regoText === "string";

    if (!hasRegoText) {
        return context.json({ message: "Request body must include the policy code" }, HTTP_BAD_REQUEST);
    }

    const installResult = await installPolicy(policyId, regoText);

    if (!installResult.isInstalled) {
        return context.json(
            { message: installResult.message, errors: installResult.compileErrors },
            HTTP_BAD_REQUEST,
        );
    }

    writePolicyFile(policyId, regoText);
    const updatedFile = buildPolicyRecord(policyId);

    return context.json({
        id: policyId,
        file: updatedFile,
        message: installResult.message,
    });
});

app.post("/api/policies/sync", async (context) => {
    const syncResult = await syncPoliciesToOpa();

    return context.json(syncResult);
});

app.get("/api/audit/resource-types", (context) => {
    const resourceTypes = buildResourceTypeOptions();

    return context.json({ resourceTypes });
});

app.get("/api/azure/resources", (context) => {
    const subscriptionId = context.req.query("subscriptionId") ?? AZURE_MOCK_SUBSCRIPTIONS[0].id;
    const resourceTypeId = context.req.query("resourceTypeId") ?? "storage";
    const resources = listAzureResourceRows(subscriptionId, resourceTypeId);

    return context.json({
        account: AZURE_MOCK_ACCOUNT,
        subscriptions: AZURE_MOCK_SUBSCRIPTIONS,
        resources,
    });
});

app.get("/api/resources", (context) => {
    const resources = readResourceSummaries();

    return context.json(resources);
});

app.get("/api/resources/:id", (context) => {
    const resourceId = context.req.param("id");
    const isSafeResourceId = isSafeId(resourceId);

    if (!isSafeResourceId) {
        return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
    }

    const fileExists = resourceFileExists(resourceId);

    if (!fileExists) {
        return context.json({ message: `There is no resource named "${resourceId}"` }, HTTP_NOT_FOUND);
    }

    const resource = readResource(resourceId);

    return context.json(resource);
});

app.post("/api/audit", async (context) => {
    const requestBody = await context.req.json<RunAuditRequest>();
    const isSingleResourceRequest = typeof requestBody.resourceId === "string" && !requestBody.resourceTypeId;

    if (isSingleResourceRequest) {
        const resourceId = requestBody.resourceId ?? "";
        const isSafeResourceId = isSafeId(resourceId);

        if (!isSafeResourceId) {
            return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
        }

        const fileExists = resourceFileExists(resourceId);

        if (!fileExists) {
            return context.json({ message: `There is no resource named "${resourceId}"` }, HTTP_NOT_FOUND);
        }

        const summary = readResourceSummary(resourceId);
        const resource = readResource(resourceId);
        const evaluation = await evaluateAudit(resource);
        const auditResult: AuditResult = {
            resourceId,
            resourceName: summary.name,
            resourceType: summary.type,
            isCompliant: evaluation.isCompliant,
            violations: evaluation.violations,
            evaluationMs: evaluation.evaluationMs,
            evaluatedAt: new Date().toISOString(),
        };

        return context.json(auditResult);
    }

    const resourceTypeId = requestBody.resourceTypeId ?? "storage";
    const typeOption = findResourceTypeOption(resourceTypeId);

    if (!typeOption || !typeOption.isEnabled) {
        return context.json(
            { message: `Resource type "${resourceTypeId}" has no enabled policies` },
            HTTP_BAD_REQUEST,
        );
    }

    const payloads = resolveResourcePayloads(requestBody);

    if (payloads.length === 0) {
        return context.json({ message: "Provide at least one resource to audit" }, HTTP_BAD_REQUEST);
    }

    const now = new Date();
    const runId = `run-${now.getTime()}`;
    const source: AuditSourceType = requestBody.source === "Azure" ? "Azure" : "Upload";
    const sourceLabel = requestBody.sourceLabel ?? (source === "Azure" ? "Azure subscription" : "JSON upload");

    const allFindings: AuditFinding[] = [];
    const resourceSummaries: AuditResourceSummary[] = [];
    let totalEvaluationMs = 0;

    for (let index = 0; index < payloads.length; index += 1) {
        const resource = payloads[index];
        const resourceName = typeof resource["name"] === "string" ? resource["name"] : `resource-${index + 1}`;
        const evaluation = await evaluateAudit(resource);

        totalEvaluationMs += evaluation.evaluationMs;

        const enriched = enrichViolations(evaluation.violations, resource, resourceName, `${runId}-r${index + 1}`);
        const highCount = enriched.filter((finding) => finding.severity === "High").length;
        const mediumCount = enriched.filter((finding) => finding.severity === "Medium").length;
        const lowCount = enriched.filter((finding) => finding.severity === "Low").length;

        resourceSummaries.push({
            name: resourceName,
            high: highCount,
            medium: mediumCount,
            low: lowCount,
            isCompliant: enriched.length === 0,
        });

        for (const finding of enriched) {
            allFindings.push(finding);
        }
    }

    allFindings.sort((first, second) => {
        const rankDiff = SEVERITY_RANK[first.severity] - SEVERITY_RANK[second.severity];

        if (rankDiff !== 0) {
            return rankDiff;
        }

        return first.policyId.localeCompare(second.policyId);
    });

    const runRecord: AuditRunRecord = {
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

    saveAuditRun(runRecord);

    return context.json({ run: runRecord });
});

app.get("/api/audit/runs/:id", (context) => {
    const runId = context.req.param("id");
    const run = findAuditRunById(runId);

    if (!run) {
        return context.json({ message: `Audit run "${runId}" not found` }, HTTP_NOT_FOUND);
    }

    return context.json({ run });
});

app.patch("/api/audit/runs/:runId/findings/:findingId", async (context) => {
    const runId = context.req.param("runId");
    const findingId = context.req.param("findingId");
    const requestBody = await context.req.json<UpdateFindingDecisionRequest>();
    const decision = requestBody.decision;

    if (decision !== "accepted" && decision !== "kept") {
        return context.json({ message: "Decision must be 'accepted' or 'kept'" }, HTTP_BAD_REQUEST);
    }

    const updatedRun = updateFindingAiDecision(runId, findingId, decision);

    if (!updatedRun) {
        return context.json({ message: "Audit run or finding not found" }, HTTP_NOT_FOUND);
    }

    return context.json({ run: updatedRun });
});

app.post("/api/audit/runs/:runId/export-pdf", async (context) => {
    const runId = context.req.param("runId");
    const run = findAuditRunById(runId);

    if (!run) {
        return context.json({ message: `Audit run "${runId}" not found` }, HTTP_NOT_FOUND);
    }

    const requestBody = await context.req.json<ExportPdfRequest>();
    const includeAiJudgmentCalls = requestBody.includeAiJudgmentCalls !== false;
    const includeRecommendedFixes = requestBody.includeRecommendedFixes !== false;
    const pdfBuffer = buildAuditPdfBuffer(run, {
        includeAiJudgmentCalls,
        includeRecommendedFixes,
    });

    const dateSlug = run.evaluatedAt.slice(0, 10);
    const fileName = `policylens-${run.resourceTypeId}-audit-${dateSlug}.pdf`;

    return new Response(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
            "Content-Type": PDF_CONTENT_TYPE,
            "Content-Disposition": `attachment; filename="${fileName}"`,
        },
    });
});

app.onError((error, context) => {
    const isNetworkFailure = error instanceof TypeError;

    if (isNetworkFailure) {
        return context.json({ message: OPA_UNREACHABLE_MESSAGE }, HTTP_BAD_GATEWAY);
    }

    console.error(error);

    return context.json({ message: error.message }, HTTP_INTERNAL_SERVER_ERROR);
});

// A missing OPA must not stop the API from booting, otherwise the UI cannot even
// load to tell you that OPA is down.
async function syncPoliciesOnBoot(): Promise<void> {
    try {
        const syncResult = await syncPoliciesToOpa();
        const installedList = syncResult.installedIds.join(", ");

        console.log(`Installed in OPA: ${installedList}`);

        const hasRemovedPolicies = syncResult.removedIds.length > 0;

        if (hasRemovedPolicies) {
            const removedList = syncResult.removedIds.join(", ");

            console.log(`Removed from OPA (no longer on disk): ${removedList}`);
        }

        for (const failure of syncResult.failedPolicies) {
            console.error(`Policy "${failure.id}" did not compile: ${failure.message}`);
        }
    } catch {
        console.warn(OPA_UNREACHABLE_MESSAGE);
        console.warn("The API is up, but policy saves and audits will fail until OPA is running.");
    }
}

async function startServer(): Promise<void> {
    await syncPoliciesOnBoot();

    serve({ fetch: app.fetch, port: SERVER_PORT });

    console.log(`PolicyLens API listening on http://localhost:${SERVER_PORT}`);
}

await startServer();
