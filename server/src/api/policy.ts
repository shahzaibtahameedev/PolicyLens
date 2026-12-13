import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
    HTTP_BAD_REQUEST,
    HTTP_CONFLICT,
    HTTP_CREATED,
    HTTP_NOT_FOUND,
    HTTP_OK,
    INVALID_ID_MESSAGE,
    OPA_ENDPOINT_DISPLAY,
} from "../constants.js";
import { createPolicy, listPolicyOverview, syncPoliciesToOpa, updatePolicy } from "../service/policy.js";
import type { PolicySaveOutcome } from "../types.js";
import { isSafeId } from "../validation.js";

type CreatePolicyRequest = {
    resourceTypeId?: string;
    code?: string;
};

type SavePolicyRequest = {
    code?: string;
    text?: string;
};

function buildSaveResponse(context: Context, outcome: PolicySaveOutcome, successStatus: ContentfulStatusCode): Response {
    switch (outcome.status) {
        case "saved":
            return context.json(
                {
                    id: outcome.file?.id,
                    file: outcome.file,
                    message: outcome.message,
                },
                successStatus,
            );
        case "invalid":
            return context.json({ message: outcome.message, errors: outcome.compileErrors }, HTTP_BAD_REQUEST);
        case "not_found":
            return context.json({ message: outcome.message }, HTTP_NOT_FOUND);
        case "conflict":
            return context.json({ message: outcome.message }, HTTP_CONFLICT);
    }
}

export const policyApi = new Hono();

policyApi.get("/", async (context) => {
    const policyOverview = await listPolicyOverview();

    return context.json({
        files: policyOverview.files,
        coverage: policyOverview.coverage,
        opaEndpoint: OPA_ENDPOINT_DISPLAY,
    });
});

policyApi.post("/", async (context) => {
    const requestBody = await context.req.json<CreatePolicyRequest>();
    const resourceTypeId = requestBody.resourceTypeId;
    const regoCode = requestBody.code;
    const hasResourceTypeId = typeof resourceTypeId === "string" && resourceTypeId.trim().length > 0;

    if (!hasResourceTypeId) {
        return context.json({ message: "Request body must include a resourceTypeId" }, HTTP_BAD_REQUEST);
    }

    const isSafeResourceTypeId = isSafeId(resourceTypeId);

    if (!isSafeResourceTypeId) {
        return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
    }

    const hasRegoCode = typeof regoCode === "string" && regoCode.trim().length > 0;

    if (!hasRegoCode) {
        return context.json({ message: "Request body must include the Rego code" }, HTTP_BAD_REQUEST);
    }

    const outcome = await createPolicy(resourceTypeId, regoCode);
    const response = buildSaveResponse(context, outcome, HTTP_CREATED);

    return response;
});

policyApi.post("/sync", async (context) => {
    const syncResult = await syncPoliciesToOpa();

    return context.json(syncResult);
});

policyApi.put("/:id", async (context) => {
    const resourceTypeId = context.req.param("id");
    const isSafeResourceTypeId = isSafeId(resourceTypeId);

    if (!isSafeResourceTypeId) {
        return context.json({ message: INVALID_ID_MESSAGE }, HTTP_BAD_REQUEST);
    }

    const requestBody = await context.req.json<SavePolicyRequest>();
    const regoText = requestBody.code ?? requestBody.text;
    const hasRegoText = typeof regoText === "string";

    if (!hasRegoText) {
        return context.json({ message: "Request body must include the policy code" }, HTTP_BAD_REQUEST);
    }

    const outcome = await updatePolicy(resourceTypeId, regoText);
    const response = buildSaveResponse(context, outcome, HTTP_OK);

    return response;
});
