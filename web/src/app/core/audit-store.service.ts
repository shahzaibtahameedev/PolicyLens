import { HttpClient, HttpParams } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";
import {
    AUDIT_RESOURCE_TYPES_URL,
    AUDIT_RUNS_URL,
    AUDIT_URL,
    AZURE_RESOURCES_URL,
    RESOURCES_URL,
} from "./constants";
import type {
    AiDecision,
    AuditRunRecord,
    AuditRunResponse,
    AuditSourceType,
    AzureResourcesResponse,
    ResourceTypeOption,
    ResourceTypesResponse,
    WorkspaceResourceSummary,
} from "./models";

export interface RunAuditPayload {
    resourceTypeId: string;
    source: AuditSourceType;
    sourceLabel: string;
    resources?: Record<string, unknown>[];
    azureResourceIds?: string[];
}

@Injectable({ providedIn: "root" })
export class AuditStoreService {
    private readonly http = inject(HttpClient);

    async getResourceTypes(): Promise<ResourceTypeOption[]> {
        const response = await firstValueFrom(this.http.get<ResourceTypesResponse>(AUDIT_RESOURCE_TYPES_URL));

        return response.resourceTypes;
    }

    async getWorkspaceResources(): Promise<WorkspaceResourceSummary[]> {
        const summaries = await firstValueFrom(this.http.get<WorkspaceResourceSummary[]>(RESOURCES_URL));

        return summaries;
    }

    async getWorkspaceResourceJson(resourceId: string): Promise<Record<string, unknown>> {
        const url = `${RESOURCES_URL}/${resourceId}`;
        const resource = await firstValueFrom(this.http.get<Record<string, unknown>>(url));

        return resource;
    }

    async getAzureResources(subscriptionId: string, resourceTypeId: string): Promise<AzureResourcesResponse> {
        const params = new HttpParams()
            .set("subscriptionId", subscriptionId)
            .set("resourceTypeId", resourceTypeId);

        const response = await firstValueFrom(
            this.http.get<AzureResourcesResponse>(AZURE_RESOURCES_URL, { params }),
        );

        return response;
    }

    async runAudit(payload: RunAuditPayload): Promise<AuditRunRecord> {
        const response = await firstValueFrom(this.http.post<AuditRunResponse>(AUDIT_URL, payload));

        return response.run;
    }

    async getAuditRun(runId: string): Promise<AuditRunRecord> {
        const url = `${AUDIT_RUNS_URL}/${runId}`;
        const response = await firstValueFrom(this.http.get<AuditRunResponse>(url));

        return response.run;
    }

    async updateFindingDecision(
        runId: string,
        findingId: string,
        decision: Exclude<AiDecision, "pending">,
    ): Promise<AuditRunRecord> {
        const url = `${AUDIT_RUNS_URL}/${runId}/findings/${findingId}`;
        const response = await firstValueFrom(this.http.patch<AuditRunResponse>(url, { decision }));

        return response.run;
    }

    async exportPdf(
        runId: string,
        options: { includeAiJudgmentCalls: boolean; includeRecommendedFixes: boolean },
    ): Promise<Blob> {
        const url = `${AUDIT_RUNS_URL}/${runId}/export-pdf`;
        const blob = await firstValueFrom(
            this.http.post(url, options, { responseType: "blob" }),
        );

        return blob;
    }
}
