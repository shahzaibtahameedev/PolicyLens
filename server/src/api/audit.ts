import { Hono } from "hono";
import {
    AZURE_MOCK_ACCOUNT,
    AZURE_MOCK_SUBSCRIPTIONS,
    getAzureResourcePayloads,
    listAzureResourceRows,
} from "../audit-catalog.js";
import {
    HTTP_BAD_REQUEST,
    HTTP_NOT_FOUND,
    HTTP_OK,
    INVALID_ID_MESSAGE,
    PDF_CONTENT_TYPE,
} from "../constants.js";
import { readResource, readResourceSummaries, resourceFileExists } from "../resource-files.js";
import {
    buildAuditPdf,
    buildResourceTypeOptions,
    findAuditRun,
    findResourceTypeOption,
    runBatchAudit,
    runSingleResourceAudit,
    updateFindingAiDecision,
} from "../service/audit.js";
import type { AiDecision, AuditSourceType } from "../types.js";
import { isSafeId } from "../validation.js";

type RunAuditRequest = {
    resourceId?: string;
    resourceTypeId?: string;
    source?: AuditSourceType;
    sourceLabel?: string;
    resources?: Record<string, unknown>[];
    azureResourceIds?: string[];
};

type UpdateFindingDecisionRequest = {
    decision?: AiDecision;
};

type ExportPdfRequest = {
    includeAiJudgmentCalls?: boolean;
    includeRecommendedFixes?: boolean;
};

const DEFAULT_RESOURCE_TYPE_ID = "storage";

function resolveResourcePayloads(requestBody: RunAuditRequest): Record<string, unknown>[] {
    const isAzureRequest = requestBody.source === "Azure" && Array.isArray(requestBody.azureResourceIds);

    if (isAzureRequest) {
        const azurePayloads = getAzureResourcePayloads(requestBody.azureResourceIds ?? []);

        return azurePayloads;
    }

    if (Array.isArray(requestBody.resources)) {
        return requestBody.resources;
    }

    return [];
}

function resolveSourceLabel(requestBody: RunAuditRequest, source: AuditSourceType): string {
    if (requestBody.sourceLabel) {
        return requestBody.sourceLabel;
    }

    if (source === "Azure") {
        return "Azure subscription";
    }

    return "JSON upload";
}

export const auditApi = new Hono();

auditApi.get("/audit/resource-types", async (context) => {
    const resourceTypes = await buildResourceTypeOptions();

    return context.json({ resourceTypes });
});

auditApi.get("/azure/resources", (context) => {
    const subscriptionId = context.req.query("subscriptionId") ?? AZURE_MOCK_SUBSCRIPTIONS[0].id;
    const resourceTypeId = context.req.query("resourceTypeId") ?? DEFAULT_RESOURCE_TYPE_ID;
    const resources = listAzureResourceRows(subscriptionId, resourceTypeId);

    return context.json({
        account: AZURE_MOCK_ACCOUNT,
        subscriptions: AZURE_MOCK_SUBSCRIPTIONS,
        resources,
    });
});

auditApi.get("/resources", (context) => {
    const resources = readResourceSummaries();

    return context.json(resources);
});

auditApi.get("/resources/:id", (context) => {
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

auditApi.post("/audit", async (context) => {
    const requestBody = await context.req.json<RunAuditRequest>();
    const resourceId = requestBody.resourceId;
    const isSingleResourceRequest = typeof resourceId === "string" && !requestBody.resourceTypeId;

    if (isSingleResourceRequest) {
        const isSafeResourceId = isSafeId(resourceId);

        if (!isSafeResourceId) {
            return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
        }

        const fileExists = resourceFileExists(resourceId);

        if (!fileExists) {
            return context.json({ message: `There is no resource named "${resourceId}"` }, HTTP_NOT_FOUND);
        }

        const auditResult = await runSingleResourceAudit(resourceId);

        if (!auditResult) {
            return context.json(
                { message: `No resource type with policies matches resource "${resourceId}"` },
                HTTP_BAD_REQUEST,
            );
        }

        return context.json(auditResult);
    }

    const resourceTypeId = requestBody.resourceTypeId ?? DEFAULT_RESOURCE_TYPE_ID;
    const typeOption = await findResourceTypeOption(resourceTypeId);
    const isTypeEnabled = typeOption !== undefined && typeOption.isEnabled;

    if (!typeOption || !isTypeEnabled) {
        return context.json(
            { message: `Resource type "${resourceTypeId}" has no enabled policies` },
            HTTP_BAD_REQUEST,
        );
    }

    const payloads = resolveResourcePayloads(requestBody);

    if (payloads.length === 0) {
        return context.json({ message: "Provide at least one resource to audit" }, HTTP_BAD_REQUEST);
    }

    const source: AuditSourceType = requestBody.source === "Azure" ? "Azure" : "Upload";
    const sourceLabel = resolveSourceLabel(requestBody, source);
    const run = await runBatchAudit(typeOption, payloads, source, sourceLabel);

    return context.json({ run });
});

auditApi.get("/audit/runs/:id", async (context) => {
    const runId = context.req.param("id");
    const run = await findAuditRun(runId);

    if (!run) {
        return context.json({ message: `Audit run "${runId}" not found` }, HTTP_NOT_FOUND);
    }

    return context.json({ run });
});

auditApi.patch("/audit/runs/:runId/findings/:findingId", async (context) => {
    const runId = context.req.param("runId");
    const findingId = context.req.param("findingId");
    const requestBody = await context.req.json<UpdateFindingDecisionRequest>();
    const decision = requestBody.decision;

    if (decision !== "accepted" && decision !== "kept") {
        return context.json({ message: "Decision must be 'accepted' or 'kept'" }, HTTP_BAD_REQUEST);
    }

    const updatedRun = await updateFindingAiDecision(runId, findingId, decision);

    if (!updatedRun) {
        return context.json({ message: "Audit run or finding not found" }, HTTP_NOT_FOUND);
    }

    return context.json({ run: updatedRun });
});

auditApi.post("/audit/runs/:runId/export-pdf", async (context) => {
    const runId = context.req.param("runId");
    const requestBody = await context.req.json<ExportPdfRequest>();
    const includeAiJudgmentCalls = requestBody.includeAiJudgmentCalls !== false;
    const includeRecommendedFixes = requestBody.includeRecommendedFixes !== false;
    const auditPdf = await buildAuditPdf(runId, { includeAiJudgmentCalls, includeRecommendedFixes });

    if (!auditPdf) {
        return context.json({ message: `Audit run "${runId}" not found` }, HTTP_NOT_FOUND);
    }

    const pdfBytes = new Uint8Array(auditPdf.pdfBuffer);

    return new Response(pdfBytes, {
        status: HTTP_OK,
        headers: {
            "Content-Type": PDF_CONTENT_TYPE,
            "Content-Disposition": `attachment; filename="${auditPdf.fileName}"`,
        },
    });
});
