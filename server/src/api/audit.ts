import { Hono } from "hono";
import { ResourceRepository } from "../repository/resource.js";
import {
    createAuditPdf,
    createAuditRun,
    getAuditResourceTypeOption,
    getAuditResourceTypeOptions,
    getAuditRun,
    getAuditSingleResourceResult,
    getAuditSourceLabel,
    updateAuditFindingDecision,
} from "../services/audit.js";
import {
    HTTP_BAD_REQUEST,
    HTTP_NOT_FOUND,
    HTTP_OK,
    INVALID_ID_MESSAGE,
    PDF_CONTENT_TYPE,
} from "../utils/constants.js";
import type { AiDecision, AuditSourceType } from "../utils/types.js";
import { isSafeId } from "../utils/utils.js";

type RunAuditRequest = {
    resourceId?: string;
    resourceTypeId?: string;
    source?: AuditSourceType;
    sourceLabel?: string;
    resources?: Record<string, unknown>[];
};

type UpdateFindingDecisionRequest = {
    decision?: AiDecision;
};

type ExportPdfRequest = {
    includeAiJudgmentCalls?: boolean;
    includeRecommendedFixes?: boolean;
};

const DEFAULT_RESOURCE_TYPE_ID = "storage";

export const auditApi = new Hono();

auditApi.get("/audit/resource-types", async (context) => {
    const resourceTypes = await getAuditResourceTypeOptions();

    return context.json({ resourceTypes });
});

auditApi.get("/resources", (context) => {
    const resources = ResourceRepository.readResourceSummaries();

    return context.json(resources);
});

auditApi.get("/resources/:id", (context) => {
    const resourceId = context.req.param("id");
    const isSafeResourceId = isSafeId(resourceId);

    if (!isSafeResourceId) {
        return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
    }

    const fileExists = ResourceRepository.resourceFileExists(resourceId);

    if (!fileExists) {
        return context.json({ message: `There is no resource named "${resourceId}"` }, HTTP_NOT_FOUND);
    }

    const resource = ResourceRepository.readResource(resourceId);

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

        const fileExists = ResourceRepository.resourceFileExists(resourceId);

        if (!fileExists) {
            return context.json({ message: `There is no resource named "${resourceId}"` }, HTTP_NOT_FOUND);
        }

        const auditResult = await getAuditSingleResourceResult(resourceId);

        if (!auditResult) {
            return context.json(
                { message: `No resource type with policies matches resource "${resourceId}"` },
                HTTP_BAD_REQUEST,
            );
        }

        return context.json(auditResult);
    }

    const resourceTypeId = requestBody.resourceTypeId ?? DEFAULT_RESOURCE_TYPE_ID;
    const typeOption = await getAuditResourceTypeOption(resourceTypeId);
    const isTypeEnabled = typeOption !== undefined && typeOption.isEnabled;

    if (!typeOption || !isTypeEnabled) {
        return context.json(
            { message: `Resource type "${resourceTypeId}" has no enabled policies` },
            HTTP_BAD_REQUEST,
        );
    }

    const requestedResources = requestBody.resources;
    const hasResourceList = Array.isArray(requestedResources);
    const payloads = hasResourceList ? requestedResources : [];

    if (payloads.length === 0) {
        return context.json({ message: "Provide at least one resource to audit" }, HTTP_BAD_REQUEST);
    }

    const source: AuditSourceType = requestBody.source === "Azure" ? "Azure" : "Upload";
    const sourceLabel = getAuditSourceLabel(requestBody.sourceLabel, source);
    const run = await createAuditRun(typeOption, payloads, source, sourceLabel);

    return context.json({ run });
});

auditApi.get("/audit/runs/:id", async (context) => {
    const runId = context.req.param("id");
    const run = await getAuditRun(runId);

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

    const updatedRun = await updateAuditFindingDecision(runId, findingId, decision);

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
    const auditPdf = await createAuditPdf(runId, { includeAiJudgmentCalls, includeRecommendedFixes });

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
