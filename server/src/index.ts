import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { auditApi } from "./api/audit.js";
import { policyApi } from "./api/policy.js";
import {
    HTTP_BAD_GATEWAY,
    HTTP_INTERNAL_SERVER_ERROR,
    OPA_ENDPOINT_DISPLAY,
    OPA_UNREACHABLE_MESSAGE,
    SERVER_PORT,
} from "./utils/constants.js";
import { OpaRepository } from "./repository/opa.js";
import { ResourceTypeRepository } from "./repository/resource-type.js";
import { getPolicyFileCount, syncPolicyFilesToOpa } from "./services/policy.js";

const app = new Hono();

app.get("/api/health", async (context) => {
    const isOpaReachable = await OpaRepository.checkOpaHealth();
    const policyCount = await getPolicyFileCount();
    const resourceCount = await ResourceTypeRepository.countResourceTypes();

    return context.json({
        isOpaReachable,
        opaEndpoint: OPA_ENDPOINT_DISPLAY,
        policyCount,
        resourceCount,
    });
});

app.route("/api/policies", policyApi);
app.route("/api", auditApi);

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
        const syncResult = await syncPolicyFilesToOpa();
        const installedList = syncResult.installedIds.join(", ");

        console.log(`Installed in OPA: ${installedList}`);

        const hasRemovedPolicies = syncResult.removedIds.length > 0;

        if (hasRemovedPolicies) {
            const removedList = syncResult.removedIds.join(", ");

            console.log(`Removed from OPA (no longer stored): ${removedList}`);
        }

        for (const failure of syncResult.failedPolicies) {
            console.error(`Policy "${failure.id}" did not compile: ${failure.message}`);
        }
    } catch (error) {
        const isNetworkFailure = error instanceof TypeError;

        if (!isNetworkFailure) {
            console.error(error);
            console.warn("The API is up, but policies could not be loaded from Supabase.");

            return;
        }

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
